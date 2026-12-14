use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::File;
use std::io::BufReader;
use std::path::Path;
use std::time::Instant;

use anyhow::{Context, Result};
use chrono::{NaiveDate, TimeZone, Utc};
use csv::ReaderBuilder;
use ringwatch_common::{DatasetKind, IbmTransferRow, make_stable_tx_id, parse_ibm_csv_record};
use rust_decimal::Decimal;
use serde::Serialize;
use sqlx::postgres::PgPoolOptions;
use sqlx::{PgPool, Postgres, Row, Transaction};
use tracing::info;

pub const DEFAULT_BATCH_SIZE: usize = 50_000;

#[derive(Debug, Clone, Serialize)]
pub struct LoadSummary {
    pub dataset_id: String,
    pub dataset_kind: String,
    pub source_file: String,
    pub csv_rows_read: u64,
    pub inserted_rows: u64,
    pub skipped_existing_rows: u64,
    pub db_total_for_source: i64,
    pub elapsed_secs: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct DailyDistributionRow {
    pub day: NaiveDate,
    pub total_txs: u64,
    pub laundering_txs: u64,
    pub laundering_rate_pct: f64,
}

pub async fn connect_pool(database_url: &str, max_connections: u32) -> Result<PgPool> {
    let pool = PgPoolOptions::new()
        .max_connections(max_connections)
        .connect(database_url)
        .await
        .context("failed to connect to PostgreSQL")?;
    Ok(pool)
}

pub async fn run_migrations(pool: &PgPool) -> Result<()> {
    sqlx::migrate!("../../db/migrations")
        .run(pool)
        .await
        .context("failed to run SQL migrations")?;
    Ok(())
}

/// Scans the IBM AML CSV once in streaming mode to inspect per-day volume and
/// laundering concentration (Requirement #3: check tail-day skew before split).
pub fn inspect_ibm_dates(csv_path: &Path) -> Result<(NaiveDate, NaiveDate, Vec<DailyDistributionRow>, u64)> {
    let file = File::open(csv_path)
        .with_context(|| format!("failed to open CSV {}", csv_path.display()))?;
    let mut reader = ReaderBuilder::new()
        .has_headers(true)
        .from_reader(BufReader::with_capacity(1 << 20, file));

    let source_file = csv_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("unknown.csv")
        .to_string();

    let mut counts: BTreeMap<NaiveDate, (u64, u64)> = BTreeMap::new();
    let mut total_rows: u64 = 0;

    for (idx, rec_res) in reader.records().enumerate() {
        let row_num = (idx as u64) + 1;
        let rec = rec_res.with_context(|| format!("CSV read error at row {row_num}"))?;
        let parsed = parse_ibm_csv_record(&rec, &source_file, row_num)?;
        let day = parsed.event_ts.date_naive();
        let entry = counts.entry(day).or_insert((0, 0));
        entry.0 += 1;
        if parsed.is_laundering == Some(1) {
            entry.1 += 1;
        }
        total_rows += 1;
    }

    let (min_day, max_day) = match (counts.keys().next(), counts.keys().next_back()) {
        (Some(a), Some(b)) => (*a, *b),
        _ => anyhow::bail!("CSV {} contained zero data rows", csv_path.display()),
    };

    let rows = counts
        .into_iter()
        .map(|(day, (total_txs, laundering_txs))| DailyDistributionRow {
            day,
            total_txs,
            laundering_txs,
            laundering_rate_pct: if total_txs > 0 {
                (laundering_txs as f64 / total_txs as f64) * 100.0
            } else {
                0.0
            },
        })
        .collect();

    Ok((min_day, max_day, rows, total_rows))
}

fn csv_escape_field(buf: &mut String, field: &str) {
    if field.contains([',', '"', '\n', '\r']) {
        buf.push('"');
        for ch in field.chars() {
            if ch == '"' {
                buf.push('"');
            }
            buf.push(ch);
        }
        buf.push('"');
    } else {
        buf.push_str(field);
    }
}

async fn flush_batch(
    pool: &PgPool,
    dataset_id: &str,
    dataset_kind: DatasetKind,
    batch: &[IbmTransferRow],
) -> Result<u64> {
    if batch.is_empty() {
        return Ok(0);
    }

    let mut bank_codes: HashSet<&str> = HashSet::new();
    let mut accounts_set: HashSet<(&str, &str)> = HashSet::new();

    for row in batch {
        bank_codes.insert(row.from_bank_code.as_str());
        bank_codes.insert(row.to_bank_code.as_str());
        accounts_set.insert((row.from_bank_code.as_str(), row.from_account_ext.as_str()));
        accounts_set.insert((row.to_bank_code.as_str(), row.to_account_ext.as_str()));
    }

    let mut tx: Transaction<'_, Postgres> = pool.begin().await?;

    // 1. Upsert distinct banks in batch
    let bank_vec: Vec<&str> = bank_codes.into_iter().collect();
    sqlx::query(
        r#"
        INSERT INTO banks (dataset_id, bank_code)
        SELECT $1, b
        FROM UNNEST($2::TEXT[]) AS t(b)
        ON CONFLICT (dataset_id, bank_code) DO NOTHING
        "#,
    )
    .bind(dataset_id)
    .bind(&bank_vec)
    .execute(&mut *tx)
    .await?;

    // 2. Upsert distinct accounts in batch
    let mut acct_banks: Vec<&str> = Vec::with_capacity(accounts_set.len());
    let mut acct_exts: Vec<&str> = Vec::with_capacity(accounts_set.len());
    for (b, a) in accounts_set {
        acct_banks.push(b);
        acct_exts.push(a);
    }

    sqlx::query(
        r#"
        INSERT INTO accounts (dataset_id, dataset_kind, bank_id, external_account_id)
        SELECT $1, $2, bk.bank_id, u.ext_acct
        FROM UNNEST($3::TEXT[], $4::TEXT[]) AS u(bank_code, ext_acct)
        JOIN banks bk
          ON bk.dataset_id = $1
         AND bk.bank_code = u.bank_code
        ON CONFLICT (dataset_id, bank_id, external_account_id) DO NOTHING
        "#,
    )
    .bind(dataset_id)
    .bind(dataset_kind)
    .bind(&acct_banks)
    .bind(&acct_exts)
    .execute(&mut *tx)
    .await?;

    // 3. Create temp staging table and stream batch via PostgreSQL COPY IN
    sqlx::query(
        r#"
        CREATE TEMP TABLE stg_ibm_tx (
            tx_id TEXT NOT NULL,
            source_file TEXT NOT NULL,
            source_row_num BIGINT NOT NULL,
            event_ts TIMESTAMPTZ NOT NULL,
            from_bank_code TEXT NOT NULL,
            from_account_ext TEXT NOT NULL,
            to_bank_code TEXT NOT NULL,
            to_account_ext TEXT NOT NULL,
            amount_paid NUMERIC(24, 8) NOT NULL,
            payment_currency TEXT NOT NULL,
            amount_received NUMERIC(24, 8) NOT NULL,
            receiving_currency TEXT NOT NULL,
            payment_format TEXT NOT NULL,
            is_laundering SMALLINT
        ) ON COMMIT DROP
        "#,
    )
    .execute(&mut *tx)
    .await?;

    let mut payload = String::with_capacity(batch.len() * 128);
    for row in batch {
        csv_escape_field(&mut payload, &row.tx_id);
        payload.push(',');
        csv_escape_field(&mut payload, &row.source_file);
        payload.push(',');
        payload.push_str(&row.source_row_num.to_string());
        payload.push(',');
        csv_escape_field(&mut payload, &row.event_ts.to_rfc3339());
        payload.push(',');
        csv_escape_field(&mut payload, &row.from_bank_code);
        payload.push(',');
        csv_escape_field(&mut payload, &row.from_account_ext);
        payload.push(',');
        csv_escape_field(&mut payload, &row.to_bank_code);
        payload.push(',');
        csv_escape_field(&mut payload, &row.to_account_ext);
        payload.push(',');
        payload.push_str(&row.amount_paid.to_string());
        payload.push(',');
        csv_escape_field(&mut payload, &row.payment_currency);
        payload.push(',');
        payload.push_str(&row.amount_received.to_string());
        payload.push(',');
        csv_escape_field(&mut payload, &row.receiving_currency);
        payload.push(',');
        csv_escape_field(&mut payload, &row.payment_format);
        payload.push(',');
        if let Some(v) = row.is_laundering {
            payload.push_str(&v.to_string());
        }
        payload.push('\n');
    }

    let mut copy_in = tx
        .copy_in_raw(
            "COPY stg_ibm_tx (tx_id, source_file, source_row_num, event_ts, from_bank_code, from_account_ext, to_bank_code, to_account_ext, amount_paid, payment_currency, amount_received, receiving_currency, payment_format, is_laundering) FROM STDIN (FORMAT CSV)",
        )
        .await?;
    copy_in.send(payload.as_bytes()).await?;
    copy_in.finish().await?;

    let res = sqlx::query(
        r#"
        INSERT INTO transactions (
            tx_id,
            dataset_id,
            dataset_kind,
            source_file,
            source_row_num,
            event_ts,
            from_account_id,
            to_account_id,
            amount_paid,
            payment_currency,
            amount_received,
            receiving_currency,
            payment_format,
            is_laundering
        )
        SELECT
            s.tx_id,
            $1,
            $2,
            s.source_file,
            s.source_row_num,
            s.event_ts,
            fa.account_id,
            ta.account_id,
            s.amount_paid,
            s.payment_currency,
            s.amount_received,
            s.receiving_currency,
            s.payment_format,
            s.is_laundering
        FROM stg_ibm_tx s
        JOIN banks fb ON fb.dataset_id = $1 AND fb.bank_code = s.from_bank_code
        JOIN accounts fa ON fa.dataset_id = $1 AND fa.bank_id = fb.bank_id AND fa.external_account_id = s.from_account_ext
        JOIN banks tb ON tb.dataset_id = $1 AND tb.bank_code = s.to_bank_code
        JOIN accounts ta ON ta.dataset_id = $1 AND ta.bank_id = tb.bank_id AND ta.external_account_id = s.to_account_ext
        ON CONFLICT (dataset_id, tx_id, event_ts) DO NOTHING
        "#,
    )
    .bind(dataset_id)
    .bind(dataset_kind)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(res.rows_affected())
}

pub async fn load_ibm_csv(
    pool: &PgPool,
    dataset_id: &str,
    csv_path: &Path,
    batch_size: usize,
) -> Result<LoadSummary> {
    let started = Instant::now();
    let (min_day, max_day, _, _) = inspect_ibm_dates(csv_path)?;

    let created_parts: i32 = sqlx::query_scalar("SELECT ensure_daily_partitions($1, $2)")
        .bind(min_day)
        .bind(max_day)
        .fetch_one(pool)
        .await?;
    info!(%min_day, %max_day, created_parts, "ensured daily partitions");

    let file = File::open(csv_path)
        .with_context(|| format!("failed to open CSV {}", csv_path.display()))?;
    let mut reader = ReaderBuilder::new()
        .has_headers(true)
        .from_reader(BufReader::with_capacity(1 << 20, file));

    let source_file = csv_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("unknown.csv")
        .to_string();

    let mut batch = Vec::with_capacity(batch_size);
    let mut csv_rows_read: u64 = 0;
    let mut inserted_rows: u64 = 0;

    for (idx, rec_res) in reader.records().enumerate() {
        let row_num = (idx as u64) + 1;
        let rec = rec_res.with_context(|| format!("CSV read error at row {row_num}"))?;
        let parsed = parse_ibm_csv_record(&rec, &source_file, row_num)?;
        batch.push(parsed);
        csv_rows_read += 1;

        if batch.len() >= batch_size {
            inserted_rows += flush_batch(pool, dataset_id, DatasetKind::Synthetic, &batch).await?;
            batch.clear();
            if csv_rows_read.is_multiple_of(250_000) {
                info!(csv_rows_read, inserted_rows, "loader progress");
            }
        }
    }

    if !batch.is_empty() {
        inserted_rows += flush_batch(pool, dataset_id, DatasetKind::Synthetic, &batch).await?;
    }

    sqlx::query("REFRESH MATERIALIZED VIEW CONCURRENTLY mv_dashboard_dataset_summary")
        .execute(pool)
        .await?;

    let db_total_for_source: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM transactions WHERE dataset_id = $1 AND source_file = $2",
    )
    .bind(dataset_id)
    .bind(&source_file)
    .fetch_one(pool)
    .await?;

    Ok(LoadSummary {
        dataset_id: dataset_id.to_string(),
        dataset_kind: DatasetKind::Synthetic.as_str().to_string(),
        source_file,
        csv_rows_read,
        inserted_rows,
        skipped_existing_rows: csv_rows_read.saturating_sub(inserted_rows),
        db_total_for_source,
        elapsed_secs: started.elapsed().as_secs_f64(),
    })
}

/// Loads the REAL Elliptic++ Bitcoin transaction-to-transaction graph into its
/// own isolated dataset namespace (`dataset_kind = 'REAL'`).
/// - Unknown labels (`class = 3`) are stored as SQL `NULL`, never coerced to `0`.
/// - `Time step` 1..49 has no exact UTC timestamp in the public CSV, so it maps
///   deterministically to ordinal partition dates `2015-01-01 + (step - 1) days`.
/// - Missing `total_BTC` values (965 rows in the official CSV) are explicitly
///   tagged via `payment_format = 'BTC_TX_FLOW_MISSING_VAL'`.
pub async fn load_elliptic_tx_graph(
    pool: &PgPool,
    dataset_id: &str,
    data_dir: &Path,
    batch_size: usize,
) -> Result<LoadSummary> {
    let started = Instant::now();
    let classes_path = data_dir.join("txs_classes.csv");
    let features_path = data_dir.join("txs_features.csv");
    let edgelist_path = data_dir.join("txs_edgelist.csv");

    // 1. Read txId -> class (1=illicit, 2=licit, 3=unknown -> None/NULL)
    let mut classes: HashMap<String, Option<i16>> = HashMap::with_capacity(210_000);
    {
        let file = File::open(&classes_path)
            .with_context(|| format!("open {}", classes_path.display()))?;
        let mut rdr = ReaderBuilder::new().has_headers(true).from_reader(BufReader::new(file));
        for rec_res in rdr.records() {
            let rec = rec_res?;
            let tx_id = rec[0].trim().to_string();
            let label = match rec[1].trim() {
                "1" => Some(1),
                "2" => Some(0),
                "3" => None,
                other => anyhow::bail!("unexpected Elliptic++ class '{other}' for txId {tx_id}"),
            };
            classes.insert(tx_id, label);
        }
    }

    // 2. Read txId -> (Time step, Option<total_BTC>) by header name
    let mut tx_meta: HashMap<String, (i64, Option<Decimal>)> = HashMap::with_capacity(210_000);
    {
        let file = File::open(&features_path)
            .with_context(|| format!("open {}", features_path.display()))?;
        let mut rdr = ReaderBuilder::new()
            .has_headers(true)
            .from_reader(BufReader::with_capacity(1 << 20, file));
        let headers = rdr.headers()?.clone();
        let idx_tx = headers.iter().position(|h| h == "txId").context("missing txId header")?;
        let idx_step = headers
            .iter()
            .position(|h| h == "Time step")
            .context("missing Time step header")?;
        let idx_btc = headers
            .iter()
            .position(|h| h == "total_BTC")
            .context("missing total_BTC header")?;

        for rec_res in rdr.records() {
            let rec = rec_res?;
            let tx_id = rec[idx_tx].trim().to_string();
            let step: i64 = rec[idx_step].trim().parse()?;
            let btc_raw = rec[idx_btc].trim();
            let btc = if btc_raw.is_empty() || btc_raw.eq_ignore_ascii_case("nan") {
                None
            } else {
                Some(
                    btc_raw
                        .parse::<Decimal>()
                        .with_context(|| format!("invalid total_BTC '{btc_raw}' for {tx_id}"))?
                        .round_dp(8),
                )
            };
            tx_meta.insert(tx_id, (step, btc));
        }
    }

    // Ensure 49 ordinal daily partitions exist (2015-01-01 .. 2015-02-18)
    let anchor = NaiveDate::from_ymd_opt(2015, 1, 1).expect("valid anchor date");
    let min_day = anchor;
    let max_day = anchor + chrono::Duration::days(48);
    let created_parts: i32 = sqlx::query_scalar("SELECT ensure_daily_partitions($1, $2)")
        .bind(min_day)
        .bind(max_day)
        .fetch_one(pool)
        .await?;
    info!(%min_day, %max_day, created_parts, "ensured Elliptic++ ordinal partitions");

    // 3. Stream txs_edgelist.csv in chunks via the same COPY + staging upsert pipeline
    let source_file = "txs_edgelist.csv".to_string();
    let file = File::open(&edgelist_path)
        .with_context(|| format!("open {}", edgelist_path.display()))?;
    let mut rdr = ReaderBuilder::new()
        .has_headers(true)
        .from_reader(BufReader::with_capacity(1 << 20, file));

    let mut batch = Vec::with_capacity(batch_size);
    let mut csv_rows_read: u64 = 0;
    let mut inserted_rows: u64 = 0;

    for (idx, rec_res) in rdr.records().enumerate() {
        let row_num = (idx as u64) + 1;
        let rec = rec_res?;
        let src = rec[0].trim();
        let dst = rec[1].trim();
        let (step, src_btc) = *tx_meta
            .get(src)
            .with_context(|| format!("missing features for txId1={src} at row {row_num}"))?;
        if !(1..=49).contains(&step) {
            anyhow::bail!("unexpected Time step {step} for txId1={src}");
        }
        let event_date = anchor + chrono::Duration::days(step - 1);
        let event_ts = Utc
            .from_utc_datetime(&event_date.and_hms_opt(0, 0, 0).expect("valid midnight"));

        let label = classes
            .get(src)
            .copied()
            .with_context(|| format!("missing class for txId1={src} at row {row_num}"))?;

        let (amount, format_tag) = match src_btc {
            Some(v) => (v, "BTC_TX_FLOW".to_string()),
            None => (Decimal::ZERO, "BTC_TX_FLOW_MISSING_VAL".to_string()),
        };

        batch.push(IbmTransferRow {
            tx_id: make_stable_tx_id(&source_file, row_num),
            source_file: source_file.clone(),
            source_row_num: i64::try_from(row_num)?,
            event_ts,
            from_bank_code: "BITCOIN_MAINNET".to_string(),
            from_account_ext: src.to_string(),
            to_bank_code: "BITCOIN_MAINNET".to_string(),
            to_account_ext: dst.to_string(),
            amount_received: amount,
            receiving_currency: "BTC".to_string(),
            amount_paid: amount,
            payment_currency: "BTC".to_string(),
            payment_format: format_tag,
            is_laundering: label,
        });
        csv_rows_read += 1;

        if batch.len() >= batch_size {
            inserted_rows += flush_batch(pool, dataset_id, DatasetKind::Real, &batch).await?;
            batch.clear();
            if csv_rows_read.is_multiple_of(50_000) {
                info!(csv_rows_read, inserted_rows, "Elliptic++ loader progress");
            }
        }
    }

    if !batch.is_empty() {
        inserted_rows += flush_batch(pool, dataset_id, DatasetKind::Real, &batch).await?;
    }

    sqlx::query("REFRESH MATERIALIZED VIEW CONCURRENTLY mv_dashboard_dataset_summary")
        .execute(pool)
        .await?;

    let db_total_for_source: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM transactions WHERE dataset_id = $1 AND source_file = $2",
    )
    .bind(dataset_id)
    .bind(&source_file)
    .fetch_one(pool)
    .await?;

    Ok(LoadSummary {
        dataset_id: dataset_id.to_string(),
        dataset_kind: DatasetKind::Real.as_str().to_string(),
        source_file,
        csv_rows_read,
        inserted_rows,
        skipped_existing_rows: csv_rows_read.saturating_sub(inserted_rows),
        db_total_for_source,
        elapsed_secs: started.elapsed().as_secs_f64(),
    })
}

pub async fn run_sql_benchmarks(pool: &PgPool, dataset_filter: Option<&str>) -> Result<()> {
    let row = if let Some(ds) = dataset_filter {
        sqlx::query(
            r#"
            SELECT dataset_id, from_account_id, date_trunc('day', event_ts) AS day_start
            FROM transactions
            WHERE dataset_id = $1
            ORDER BY is_laundering DESC NULLS LAST, event_ts ASC
            LIMIT 1
            "#,
        )
        .bind(ds)
        .fetch_optional(pool)
        .await?
    } else {
        sqlx::query(
            r#"
            SELECT dataset_id, from_account_id, date_trunc('day', event_ts) AS day_start
            FROM transactions
            ORDER BY is_laundering DESC NULLS LAST, event_ts ASC
            LIMIT 1
            "#,
        )
        .fetch_optional(pool)
        .await?
    };

    let Some(r) = row else {
        anyhow::bail!("transactions table is empty; load data before running bench-sql");
    };

    let dataset_id: String = r.get("dataset_id");
    let account_id: i64 = r.get("from_account_id");
    let win_start: chrono::DateTime<Utc> = r.get("day_start");
    let win_end = win_start + chrono::Duration::days(2);

    println!("Benchmark target: dataset={dataset_id}, account_id={account_id}, window=[{win_start}, {win_end})");

    // Compare EXPLAIN ANALYZE with index scan vs forced sequential scan (rolled-back SET LOCAL)
    for (label, disable_idx) in [("BEFORE_INDEX (enable_indexscan=off, enable_bitmapscan=off)", true), ("AFTER_INDEX (default planner)", false)] {
        let mut tx = pool.begin().await?;
        if disable_idx {
            sqlx::query("SET LOCAL enable_indexscan = off")
                .execute(&mut *tx)
                .await?;
            sqlx::query("SET LOCAL enable_bitmapscan = off")
                .execute(&mut *tx)
                .await?;
        }
        let plan_rows: Vec<String> = sqlx::query_scalar(
            r#"
            EXPLAIN (ANALYZE, BUFFERS)
            SELECT tx_id, to_account_id, event_ts, amount_paid, payment_format
            FROM transactions
            WHERE dataset_id = $1
              AND from_account_id = $2
              AND event_ts >= $3
              AND event_ts < $4
            ORDER BY event_ts DESC
            LIMIT 50
            "#,
        )
        .bind(&dataset_id)
        .bind(account_id)
        .bind(win_start)
        .bind(win_end)
        .fetch_all(&mut *tx)
        .await?;

        println!("\n--- {label} ---");
        for line in plan_rows {
            println!("{line}");
        }
        tx.rollback().await?;
    }

    Ok(())
}
