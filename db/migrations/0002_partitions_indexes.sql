-- Daily range partitions for IBM AML window + helper for dynamic date expansion,
-- plus composite and partial indexes on transactions, accounts, alerts, and cases.

CREATE OR REPLACE FUNCTION ensure_daily_partitions(p_start DATE, p_end DATE)
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
    d DATE := p_start;
    created_count INTEGER := 0;
    tx_part TEXT;
    feat_part TEXT;
    d_next DATE;
BEGIN
    IF p_end < p_start THEN
        RAISE EXCEPTION 'ensure_daily_partitions: end date % < start date %', p_end, p_start;
    END IF;

    WHILE d <= p_end LOOP
        d_next := d + 1;
        tx_part := format('transactions_%s', to_char(d, 'YYYY_MM_DD'));
        feat_part := format('features_%s', to_char(d, 'YYYY_MM_DD'));

        IF to_regclass(tx_part) IS NULL THEN
            EXECUTE format(
                'CREATE TABLE %I PARTITION OF transactions FOR VALUES FROM (%L) TO (%L)',
                tx_part,
                (d::TEXT || ' 00:00:00+00')::TIMESTAMPTZ,
                (d_next::TEXT || ' 00:00:00+00')::TIMESTAMPTZ
            );
            created_count := created_count + 1;
        END IF;

        IF to_regclass(feat_part) IS NULL THEN
            EXECUTE format(
                'CREATE TABLE %I PARTITION OF features FOR VALUES FROM (%L) TO (%L)',
                feat_part,
                (d::TEXT || ' 00:00:00+00')::TIMESTAMPTZ,
                (d_next::TEXT || ' 00:00:00+00')::TIMESTAMPTZ
            );
        END IF;

        d := d_next;
    END LOOP;

    RETURN created_count;
END;
$$;

-- Pre-create September 2022 daily partitions (IBM AML primary window)
SELECT ensure_daily_partitions(DATE '2022-08-31', DATE '2022-09-30');

-- Fallback partitions for out-of-window events (kept empty when ensure_daily_partitions runs first)
CREATE TABLE transactions_default PARTITION OF transactions DEFAULT;
CREATE TABLE features_default PARTITION OF features DEFAULT;

-- Composite indexes for sender/receiver time-window graph and CTE queries
CREATE INDEX idx_tx_from_ts
    ON transactions (dataset_id, from_account_id, event_ts DESC);

CREATE INDEX idx_tx_to_ts
    ON transactions (dataset_id, to_account_id, event_ts DESC);

CREATE INDEX idx_tx_dataset_ts
    ON transactions (dataset_id, event_ts ASC);

-- Partial index targeting known illicit transactions (sparse ~0.1% positive class)
CREATE INDEX idx_tx_laundering_partial
    ON transactions (dataset_id, event_ts, from_account_id, to_account_id)
    WHERE is_laundering = 1;

-- Account lookup index for search & loader resolution
CREATE INDEX idx_accounts_dataset_ext
    ON accounts (dataset_id, external_account_id);

-- Partial index for live alert queue (open / in_review alerts sorted by risk)
CREATE INDEX idx_alerts_active_queue
    ON alerts (dataset_id, risk_score DESC, created_at DESC)
    WHERE status IN ('open', 'in_review');

CREATE INDEX idx_alerts_ring_id
    ON alerts (ring_id)
    WHERE ring_id IS NOT NULL;

CREATE INDEX idx_cases_status_updated
    ON cases (status, updated_at DESC);

CREATE INDEX idx_ring_members_account
    ON ring_members (account_id, ring_id);

CREATE INDEX idx_analyst_actions_case_ts
    ON analyst_actions (case_id, created_at ASC);
