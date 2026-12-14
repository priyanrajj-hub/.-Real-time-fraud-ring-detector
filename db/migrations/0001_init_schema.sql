-- RingWatch Phase 1 Schema (3NF, NUMERIC money, stable source_file:row_num TX IDs, partitioned transactions & features)

CREATE TYPE dataset_kind AS ENUM ('SYNTHETIC', 'REAL');

CREATE TABLE banks (
    bank_id BIGSERIAL PRIMARY KEY,
    dataset_id TEXT NOT NULL,
    bank_code TEXT NOT NULL,
    bank_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_banks_dataset_code UNIQUE (dataset_id, bank_code)
);

CREATE TABLE accounts (
    account_id BIGSERIAL PRIMARY KEY,
    dataset_id TEXT NOT NULL,
    dataset_kind dataset_kind NOT NULL,
    bank_id BIGINT NOT NULL REFERENCES banks(bank_id) ON DELETE RESTRICT,
    external_account_id TEXT NOT NULL,
    account_label TEXT,
    first_seen_ts TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_accounts_dataset_bank_ext UNIQUE (dataset_id, bank_id, external_account_id)
);

-- Partitioned by RANGE (event_ts).
-- Primary key uses (dataset_id, tx_id, event_ts) where tx_id = "<source_file>:<row_num>"
-- so identical transfer rows are never deduplicated by content.
CREATE TABLE transactions (
    tx_id TEXT NOT NULL,
    dataset_id TEXT NOT NULL,
    dataset_kind dataset_kind NOT NULL,
    source_file TEXT NOT NULL,
    source_row_num BIGINT NOT NULL CHECK (source_row_num >= 1),
    event_ts TIMESTAMPTZ NOT NULL,
    from_account_id BIGINT NOT NULL REFERENCES accounts(account_id) ON DELETE RESTRICT,
    to_account_id BIGINT NOT NULL REFERENCES accounts(account_id) ON DELETE RESTRICT,
    amount_paid NUMERIC(20, 4) NOT NULL CHECK (amount_paid >= 0),
    payment_currency TEXT NOT NULL,
    amount_received NUMERIC(20, 4) NOT NULL CHECK (amount_received >= 0),
    receiving_currency TEXT NOT NULL,
    payment_format TEXT NOT NULL,
    is_laundering SMALLINT CHECK (is_laundering IN (0, 1)),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pk_transactions PRIMARY KEY (dataset_id, tx_id, event_ts),
    CONSTRAINT uq_transactions_source_pos UNIQUE (dataset_id, source_file, source_row_num, event_ts)
) PARTITION BY RANGE (event_ts);

-- Partitioned causal features aligned with transactions
CREATE TABLE features (
    dataset_id TEXT NOT NULL,
    tx_id TEXT NOT NULL,
    event_ts TIMESTAMPTZ NOT NULL,
    feature_version TEXT NOT NULL,
    tx_features JSONB NOT NULL,
    graph_features JSONB NOT NULL DEFAULT '{}'::jsonb,
    amount_usd_norm NUMERIC(20, 4),
    out_degree_1h INTEGER NOT NULL DEFAULT 0 CHECK (out_degree_1h >= 0),
    in_degree_1h INTEGER NOT NULL DEFAULT 0 CHECK (in_degree_1h >= 0),
    fan_out_24h INTEGER NOT NULL DEFAULT 0 CHECK (fan_out_24h >= 0),
    fan_in_24h INTEGER NOT NULL DEFAULT 0 CHECK (fan_in_24h >= 0),
    cycle_count_24h INTEGER NOT NULL DEFAULT 0 CHECK (cycle_count_24h >= 0),
    computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pk_features PRIMARY KEY (dataset_id, tx_id, event_ts, feature_version),
    CONSTRAINT fk_features_tx FOREIGN KEY (dataset_id, tx_id, event_ts)
        REFERENCES transactions(dataset_id, tx_id, event_ts) ON DELETE CASCADE
) PARTITION BY RANGE (event_ts);

CREATE TABLE model_runs (
    model_run_id UUID PRIMARY KEY,
    dataset_id TEXT NOT NULL,
    dataset_kind dataset_kind NOT NULL,
    model_name TEXT NOT NULL,
    model_version TEXT NOT NULL,
    artifact_sha256 TEXT NOT NULL,
    threshold NUMERIC(6, 5) NOT NULL CHECK (threshold >= 0 AND threshold <= 1),
    metrics_json JSONB NOT NULL,
    ablation_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE rings (
    ring_id UUID PRIMARY KEY,
    dataset_id TEXT NOT NULL,
    dataset_kind dataset_kind NOT NULL,
    window_start TIMESTAMPTZ NOT NULL,
    window_end TIMESTAMPTZ NOT NULL,
    detection_method TEXT NOT NULL,
    pattern_type TEXT,
    risk_score NUMERIC(6, 5) NOT NULL CHECK (risk_score >= 0 AND risk_score <= 1),
    member_count INTEGER NOT NULL CHECK (member_count >= 1),
    total_amount NUMERIC(20, 4) NOT NULL CHECK (total_amount >= 0),
    status TEXT NOT NULL CHECK (status IN ('open', 'under_review', 'confirmed_suspicious', 'dismissed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_rings_window CHECK (window_end >= window_start)
);

CREATE TABLE ring_members (
    ring_id UUID NOT NULL REFERENCES rings(ring_id) ON DELETE CASCADE,
    account_id BIGINT NOT NULL REFERENCES accounts(account_id) ON DELETE RESTRICT,
    role TEXT NOT NULL CHECK (role IN ('originator', 'intermediary', 'beneficiary', 'hub', 'member')),
    hop_distance INTEGER NOT NULL DEFAULT 0 CHECK (hop_distance >= 0),
    added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pk_ring_members PRIMARY KEY (ring_id, account_id)
);

CREATE TABLE alerts (
    alert_id UUID PRIMARY KEY,
    dataset_id TEXT NOT NULL,
    dataset_kind dataset_kind NOT NULL,
    tx_id TEXT NOT NULL,
    event_ts TIMESTAMPTZ NOT NULL,
    ring_id UUID REFERENCES rings(ring_id) ON DELETE SET NULL,
    model_run_id UUID NOT NULL REFERENCES model_runs(model_run_id) ON DELETE RESTRICT,
    risk_score NUMERIC(6, 5) NOT NULL CHECK (risk_score >= 0 AND risk_score <= 1),
    severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
    reasons_json JSONB NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'in_review', 'confirmed_suspicious', 'dismissed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_alerts_tx_model UNIQUE (dataset_id, tx_id, event_ts, model_run_id),
    CONSTRAINT fk_alerts_tx FOREIGN KEY (dataset_id, tx_id, event_ts)
        REFERENCES transactions(dataset_id, tx_id, event_ts) ON DELETE RESTRICT
);

CREATE TABLE cases (
    case_id UUID PRIMARY KEY,
    alert_id UUID NOT NULL UNIQUE REFERENCES alerts(alert_id) ON DELETE RESTRICT,
    ring_id UUID REFERENCES rings(ring_id) ON DELETE SET NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'under_review', 'confirmed_suspicious', 'dismissed')),
    assigned_to TEXT,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    resolution_note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE analyst_actions (
    action_id BIGSERIAL PRIMARY KEY,
    case_id UUID NOT NULL REFERENCES cases(case_id) ON DELETE RESTRICT,
    alert_id UUID NOT NULL REFERENCES alerts(alert_id) ON DELETE RESTRICT,
    actor_id TEXT NOT NULL,
    actor_role TEXT NOT NULL CHECK (actor_role IN ('analyst', 'admin')),
    action_type TEXT NOT NULL CHECK (
        action_type IN ('assign', 'comment', 'confirm_suspicious', 'dismiss', 'reopen', 'escalate')
    ),
    previous_status TEXT,
    new_status TEXT,
    notes TEXT NOT NULL CHECK (length(trim(notes)) > 0),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
