# RingWatch Database Design, 3NF Normalization & ER Diagram

## Entity-Relationship Diagram

```mermaid
erDiagram
    BANKS ||--o{ ACCOUNTS : "hosts"
    ACCOUNTS ||--o{ TRANSACTIONS : "sends (from_account_id)"
    ACCOUNTS ||--o{ TRANSACTIONS : "receives (to_account_id)"
    TRANSACTIONS ||--o{ FEATURES : "has causal vector"
    TRANSACTIONS ||--o{ ALERTS : "triggers"
    MODEL_RUNS ||--o{ ALERTS : "scored by"
    RINGS ||--o{ RING_MEMBERS : "contains"
    ACCOUNTS ||--o{ RING_MEMBERS : "participates"
    RINGS ||--o{ ALERTS : "groups"
    ALERTS ||--|| CASES : "opens"
    RINGS ||--o{ CASES : "links"
    CASES ||--o{ ANALYST_ACTIONS : "audited by"
    ALERTS ||--o{ ANALYST_ACTIONS : "referenced in"

    BANKS {
        bigserial bank_id PK
        text dataset_id UK
        text bank_code UK
        text bank_name
    }
    ACCOUNTS {
        bigserial account_id PK
        text dataset_id UK
        dataset_kind dataset_kind
        bigint bank_id FK
        text external_account_id UK
        text account_label
    }
    TRANSACTIONS {
        text tx_id PK
        text dataset_id PK
        timestamptz event_ts PK
        dataset_kind dataset_kind
        text source_file UK
        bigint source_row_num UK
        bigint from_account_id FK
        bigint to_account_id FK
        numeric amount_paid
        text payment_currency
        numeric amount_received
        text receiving_currency
        text payment_format
        smallint is_laundering
    }
    FEATURES {
        text dataset_id PK
        text tx_id PK
        timestamptz event_ts PK
        text feature_version PK
        jsonb tx_features
        jsonb graph_features
        numeric amount_usd_norm
    }
    MODEL_RUNS {
        uuid model_run_id PK
        text dataset_id
        dataset_kind dataset_kind
        text model_name
        text model_version
        text artifact_sha256
        numeric threshold
        jsonb metrics_json
    }
    RINGS {
        uuid ring_id PK
        text dataset_id
        dataset_kind dataset_kind
        timestamptz window_start
        timestamptz window_end
        text detection_method
        text pattern_type
        numeric risk_score
        int member_count
        numeric total_amount
        text status
    }
    RING_MEMBERS {
        uuid ring_id PK,FK
        bigint account_id PK,FK
        text role
        int hop_distance
    }
    ALERTS {
        uuid alert_id PK
        text dataset_id
        dataset_kind dataset_kind
        text tx_id FK
        timestamptz event_ts FK
        uuid ring_id FK
        uuid model_run_id FK
        numeric risk_score
        text severity
        jsonb reasons_json
        text status
    }
    CASES {
        uuid case_id PK
        uuid alert_id UK,FK
        uuid ring_id FK
        text status
        text assigned_to
        int version
        text resolution_note
    }
    ANALYST_ACTIONS {
        bigserial action_id PK
        uuid case_id FK
        uuid alert_id FK
        text actor_id
        text actor_role
        text action_type
        text previous_status
        text new_status
        text notes
    }
```

## Key Design Choices

1. **Stable Non-Content Transaction ID (`tx_id`):**
   - `tx_id = "<source_file>:<source_row_num>"` (e.g., `HI-Small_Trans.csv:42`).
   - Identical transfer rows in the same file remain distinct records and are never collapsed by content hashing, while repeated loads of the same file are 100% idempotent via `ON CONFLICT (dataset_id, tx_id, event_ts) DO NOTHING`.
2. **3NF Normalization:**
   - **1NF:** Atomic columns, explicit primary keys, no repeating groups (`ring_members` resolves M:N `rings`–`accounts`).
   - **2NF:** All non-key columns depend on the full composite key (`ring_members.role`, `features.*` depend on full `(dataset_id, tx_id, event_ts, feature_version)`).
   - **3NF:** Transitive dependencies are eliminated: `banks` metadata depends only on `bank_id` (not repeated on every `account` or `transaction`); `accounts` external identifiers map once to `account_id` instead of storing bank/account text pairs across millions of `transactions`; `model_runs` metrics and thresholds live once per run instead of on every `alert`; mutable case state (`cases`) is separated from immutable audit history (`analyst_actions`).
   - **Controlled Denormalization:** `transactions.dataset_kind` and `alerts.dataset_kind` carry the dataset provenance enum (`SYNTHETIC` vs `REAL`) so partitioned scans and dashboard filters never risk merging datasets or require extra joins on every row.
3. **Money Precision:** All monetary quantities (`amount_paid`, `amount_received`, `total_amount`) use `NUMERIC(20, 4)` rather than floating-point types.
4. **Daily Partitioning & Indexes:**
   - `transactions` and `features` are partitioned by `RANGE (event_ts)` daily (`ensure_daily_partitions()`).
   - Composite indexes `(dataset_id, from_account_id, event_ts DESC)` and `(dataset_id, to_account_id, event_ts DESC)` accelerate sliding-window graph lookups and the recursive CTE money-trail query.
   - Sparse partial indexes cover `WHERE is_laundering = 1` (~0.1% of IBM AML) and `WHERE status IN ('open', 'in_review')` on `alerts`.
5. **Append-Only Audit & RBAC:**
   - `trg_analyst_actions_append_only` rejects any `UPDATE` or `DELETE` on `analyst_actions` with SQLSTATE `42501`.
   - `ringwatch_analyst` has `SELECT` on operational tables, `INSERT, UPDATE` on `cases`/`alerts`/`rings`, and `INSERT`-only on `analyst_actions`. `ringwatch_admin` adds DDL/model-run management while remaining bound by the audit trigger.
6. **Concurrency & Isolation:**
   - Alert creation + ring upsert + case initialization occur in a single atomic transaction (`READ COMMITTED` with `ON CONFLICT` / `SELECT ... FOR UPDATE`).
   - Analyst case decisions use optimistic concurrency (`WHERE case_id = $1 AND version = $2`) inside a transaction that simultaneously updates `cases`, updates `alerts.status`, and appends to `analyst_actions`, preventing lost updates when two analysts open the same alert.
