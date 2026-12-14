use std::io::Write;
use std::path::PathBuf;

use chrono::{TimeZone, Utc};
use ringwatch_common::DatasetKind;
use ringwatch_loader::{connect_pool, load_ibm_csv, run_migrations};
use rust_decimal::Decimal;
use sqlx::Row;
use uuid::Uuid;

fn test_db_url() -> String {
    std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://ringwatch:ringwatch_dev_change_me@127.0.0.1:5434/ringwatch".to_string())
}

fn write_temp_csv(name: &str, body: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("ringwatch_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let path = dir.join(name);
    let mut f = std::fs::File::create(&path).expect("create temp csv");
    f.write_all(body.as_bytes()).expect("write csv");
    path
}

#[tokio::test]
#[ignore = "requires live PostgreSQL (start via `make up`)"]
async fn phase1_db_idempotency_audit_roles_concurrency_and_cte() {
    let pool = connect_pool(&test_db_url(), 8)
        .await
        .expect("connect to test postgres");
    run_migrations(&pool).await.expect("run migrations");

    let dataset_id = format!("test_phase1_{}", Uuid::new_v4().simple());
    let csv_body = "\
Timestamp,From Bank,Account,To Bank,Account,Amount Received,Receiving Currency,Amount Paid,Payment Currency,Payment Format,Is Laundering
2022/09/01 00:20,10,ACC_A,20,ACC_B,5000.00,US Dollar,5000.00,US Dollar,Wire,1
2022/09/01 00:20,10,ACC_A,20,ACC_B,5000.00,US Dollar,5000.00,US Dollar,Wire,1
2022/09/01 01:15,20,ACC_B,30,ACC_C,4900.00,US Dollar,4900.00,US Dollar,ACH,1
2022/09/01 00:05,30,ACC_C,40,ACC_D,4800.00,US Dollar,4800.00,US Dollar,ACH,0
";
    let csv_path = write_temp_csv("HI-Test_Trans.csv", csv_body);

    // 1. First load: identical rows 1 and 2 must BOTH be stored with distinct tx_ids
    let first = load_ibm_csv(&pool, &dataset_id, &csv_path, 100)
        .await
        .expect("first load succeeds");
    assert_eq!(first.csv_rows_read, 4);
    assert_eq!(first.inserted_rows, 4);
    assert_eq!(first.db_total_for_source, 4);

    // 2. Second load: idempotent rerun adds 0 rows
    let second = load_ibm_csv(&pool, &dataset_id, &csv_path, 100)
        .await
        .expect("second load succeeds");
    assert_eq!(second.csv_rows_read, 4);
    assert_eq!(second.inserted_rows, 0);
    assert_eq!(second.db_total_for_source, 4);

    // 3. Verify daily partition placement
    let part_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM transactions_2022_09_01 WHERE dataset_id = $1",
    )
    .bind(&dataset_id)
    .fetch_one(&pool)
    .await
    .expect("query daily partition");
    assert_eq!(part_count, 4);

    // 4. Verify recursive CTE money trail respects forward time ordering (ACC_A -> ACC_B -> ACC_C, NOT ACC_C -> ACC_D at 00:05)
    let acc_a: i64 = sqlx::query_scalar(
        "SELECT account_id FROM accounts WHERE dataset_id = $1 AND external_account_id = 'ACC_A'",
    )
    .bind(&dataset_id)
    .fetch_one(&pool)
    .await
    .expect("fetch ACC_A");

    let win_start = Utc.with_ymd_and_hms(2022, 9, 1, 0, 0, 0).unwrap();
    let win_end = Utc.with_ymd_and_hms(2022, 9, 2, 0, 0, 0).unwrap();
    let trail_rows = sqlx::query(
        r#"
        WITH RECURSIVE money_trail AS (
            SELECT
                t.tx_id, t.from_account_id, t.to_account_id, t.event_ts,
                1 AS hop_depth, ARRAY[t.from_account_id, t.to_account_id] AS account_path
            FROM transactions t
            WHERE t.dataset_id = $1 AND t.from_account_id = $2
              AND t.event_ts >= $3 AND t.event_ts <= $4 AND t.amount_paid >= $5
            UNION ALL
            SELECT
                nxt.tx_id, nxt.from_account_id, nxt.to_account_id, nxt.event_ts,
                mt.hop_depth + 1, mt.account_path || nxt.to_account_id
            FROM money_trail mt
            JOIN transactions nxt
              ON nxt.dataset_id = $1
             AND nxt.from_account_id = mt.to_account_id
             AND nxt.event_ts >= mt.event_ts
             AND nxt.event_ts <= $4
             AND nxt.amount_paid >= $5
            WHERE mt.hop_depth < 4
              AND NOT (nxt.to_account_id = ANY(mt.account_path))
        )
        SELECT tx_id, hop_depth FROM money_trail ORDER BY hop_depth, tx_id
        "#,
    )
    .bind(&dataset_id)
    .bind(acc_a)
    .bind(win_start)
    .bind(win_end)
    .bind(Decimal::new(100, 0))
    .fetch_all(&pool)
    .await
    .expect("run recursive CTE");

    // 2 hop-1 rows (row 1 & row 2) + 2 hop-2 rows (row 3 reached from both row 1 & row 2) = 4 trail edges; row 4 at 00:05 excluded
    assert_eq!(trail_rows.len(), 4);
    assert!(trail_rows.iter().all(|r| r.get::<String, _>("tx_id") != "HI-Test_Trans.csv:4"));

    // 5. Verify materialized view aggregated dataset totals
    let mv_total: i64 = sqlx::query_scalar(
        "SELECT total_transactions FROM mv_dashboard_dataset_summary WHERE dataset_id = $1",
    )
    .bind(&dataset_id)
    .fetch_one(&pool)
    .await
    .expect("query materialized view");
    assert_eq!(mv_total, 4);

    // 6. Verify transactional alert + case creation, optimistic concurrency, and append-only audit log
    let model_run_id = Uuid::new_v4();
    let ring_id = Uuid::new_v4();
    let alert_id = Uuid::new_v4();
    let case_id = Uuid::new_v4();
    let tx_ts = Utc.with_ymd_and_hms(2022, 9, 1, 0, 20, 0).unwrap();

    sqlx::query(
        "INSERT INTO model_runs (model_run_id, dataset_id, dataset_kind, model_name, model_version, artifact_sha256, threshold, metrics_json) VALUES ($1, $2, $3, 'lightgbm', 'v1', 'sha256-test', 0.5, '{}'::jsonb)",
    )
    .bind(model_run_id)
    .bind(&dataset_id)
    .bind(DatasetKind::Synthetic)
    .execute(&pool)
    .await
    .expect("insert model_run");

    sqlx::query(
        "INSERT INTO rings (ring_id, dataset_id, dataset_kind, window_start, window_end, detection_method, pattern_type, risk_score, member_count, total_amount, status) VALUES ($1, $2, $3, $4, $5, 'cycle', 'CYCLE', 0.91000, 3, 9900.00, 'open')",
    )
    .bind(ring_id)
    .bind(&dataset_id)
    .bind(DatasetKind::Synthetic)
    .bind(win_start)
    .bind(win_end)
    .execute(&pool)
    .await
    .expect("insert ring");

    sqlx::query(
        "INSERT INTO alerts (alert_id, dataset_id, dataset_kind, tx_id, event_ts, ring_id, model_run_id, risk_score, severity, reasons_json, status) VALUES ($1, $2, $3, 'HI-Test_Trans.csv:1', $4, $5, $6, 0.91000, 'high', '{\"summary\":\"test\"}'::jsonb, 'open')",
    )
    .bind(alert_id)
    .bind(&dataset_id)
    .bind(DatasetKind::Synthetic)
    .bind(tx_ts)
    .bind(ring_id)
    .bind(model_run_id)
    .execute(&pool)
    .await
    .expect("insert alert");

    sqlx::query(
        "INSERT INTO cases (case_id, alert_id, ring_id, status) VALUES ($1, $2, $3, 'open')",
    )
    .bind(case_id)
    .bind(alert_id)
    .bind(ring_id)
    .execute(&pool)
    .await
    .expect("insert case");

    // Simulate two analysts racing with version=1
    let res1 = sqlx::query(
        "UPDATE cases SET status = 'confirmed_suspicious', version = version + 1, resolution_note = 'confirmed cycle' WHERE case_id = $1 AND version = 1",
    )
    .bind(case_id)
    .execute(&pool)
    .await
    .expect("update 1");
    assert_eq!(res1.rows_affected(), 1);

    let res2 = sqlx::query(
        "UPDATE cases SET status = 'dismissed', version = version + 1, resolution_note = 'stale write' WHERE case_id = $1 AND version = 1",
    )
    .bind(case_id)
    .execute(&pool)
    .await
    .expect("update 2");
    assert_eq!(res2.rows_affected(), 0);

    // Append audit log entry
    let action_id: i64 = sqlx::query_scalar(
        "INSERT INTO analyst_actions (case_id, alert_id, actor_id, actor_role, action_type, previous_status, new_status, notes) VALUES ($1, $2, 'analyst_1', 'analyst', 'confirm_suspicious', 'open', 'confirmed_suspicious', 'Verified 3-hop cycle') RETURNING action_id",
    )
    .bind(case_id)
    .bind(alert_id)
    .fetch_one(&pool)
    .await
    .expect("insert audit row");

    // Attempt forbidden UPDATE & DELETE on append-only audit log
    let upd_err = sqlx::query("UPDATE analyst_actions SET notes = 'tampered' WHERE action_id = $1")
        .bind(action_id)
        .execute(&pool)
        .await
        .expect_err("audit update must fail");
    assert!(upd_err.to_string().contains("append-only"));

    let del_err = sqlx::query("DELETE FROM analyst_actions WHERE action_id = $1")
        .bind(action_id)
        .execute(&pool)
        .await
        .expect_err("audit delete must fail");
    assert!(del_err.to_string().contains("append-only"));

    // Verify ringwatch_analyst role cannot delete transactions
    let mut tx_role = pool.begin().await.expect("begin role tx");
    sqlx::query("SET LOCAL ROLE ringwatch_analyst")
        .execute(&mut *tx_role)
        .await
        .expect("set role analyst");
    let priv_err = sqlx::query("DELETE FROM transactions WHERE dataset_id = $1")
        .bind(&dataset_id)
        .execute(&mut *tx_role)
        .await
        .expect_err("analyst cannot delete transactions");
    assert!(priv_err.to_string().to_lowercase().contains("permission denied"));
    tx_role.rollback().await.expect("rollback role tx");
}
