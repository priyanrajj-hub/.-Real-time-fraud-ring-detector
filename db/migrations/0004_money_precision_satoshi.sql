-- Widen monetary columns to NUMERIC(24, 8) so both fiat (2-4 dp) and Bitcoin
-- satoshi amounts (e.g. Elliptic++ min total_BTC = 6e-06 BTC) store without truncation.

DROP MATERIALIZED VIEW IF EXISTS mv_dashboard_dataset_summary;

ALTER TABLE transactions
    ALTER COLUMN amount_paid TYPE NUMERIC(24, 8),
    ALTER COLUMN amount_received TYPE NUMERIC(24, 8);

ALTER TABLE rings
    ALTER COLUMN total_amount TYPE NUMERIC(24, 8);

CREATE MATERIALIZED VIEW mv_dashboard_dataset_summary AS
SELECT
    t.dataset_id,
    t.dataset_kind,
    date_trunc('day', t.event_ts)::DATE AS tx_day,
    COUNT(*)::BIGINT AS total_transactions,
    COALESCE(SUM(t.amount_paid), 0)::NUMERIC(28, 8) AS total_volume_paid,
    COUNT(*) FILTER (WHERE t.is_laundering = 1)::BIGINT AS labeled_laundering_count,
    COUNT(*) FILTER (WHERE t.is_laundering IS NULL)::BIGINT AS unknown_label_count,
    COALESCE(a.alert_count, 0)::BIGINT AS alert_count,
    COALESCE(a.open_alert_count, 0)::BIGINT AS open_alert_count,
    COALESCE(a.confirmed_count, 0)::BIGINT AS confirmed_count,
    COALESCE(a.dismissed_count, 0)::BIGINT AS dismissed_count
FROM transactions t
LEFT JOIN (
    SELECT
        dataset_id,
        date_trunc('day', event_ts)::DATE AS alert_day,
        COUNT(*) AS alert_count,
        COUNT(*) FILTER (WHERE status IN ('open', 'in_review')) AS open_alert_count,
        COUNT(*) FILTER (WHERE status = 'confirmed_suspicious') AS confirmed_count,
        COUNT(*) FILTER (WHERE status = 'dismissed') AS dismissed_count
    FROM alerts
    GROUP BY dataset_id, date_trunc('day', event_ts)::DATE
) a
    ON a.dataset_id = t.dataset_id
   AND a.alert_day = date_trunc('day', t.event_ts)::DATE
GROUP BY
    t.dataset_id,
    t.dataset_kind,
    date_trunc('day', t.event_ts)::DATE,
    a.alert_count,
    a.open_alert_count,
    a.confirmed_count,
    a.dismissed_count;

CREATE UNIQUE INDEX uq_mv_dashboard_dataset_summary
    ON mv_dashboard_dataset_summary (dataset_id, dataset_kind, tx_day);

GRANT SELECT ON mv_dashboard_dataset_summary TO ringwatch_analyst, ringwatch_admin;
