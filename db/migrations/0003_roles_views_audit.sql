-- Append-only audit enforcement, dashboard materialized view, and analyst/admin DB roles

-- 1. Enforce append-only semantics on analyst_actions
CREATE OR REPLACE FUNCTION fn_prevent_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'analyst_actions is an append-only audit log; % is prohibited', TG_OP
        USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER trg_analyst_actions_append_only
    BEFORE UPDATE OR DELETE ON analyst_actions
    FOR EACH ROW
    EXECUTE FUNCTION fn_prevent_audit_mutation();

-- 2. Materialized view for dashboard overview KPIs (fast read, concurrent refreshable)
CREATE MATERIALIZED VIEW mv_dashboard_dataset_summary AS
SELECT
    t.dataset_id,
    t.dataset_kind,
    date_trunc('day', t.event_ts)::DATE AS tx_day,
    COUNT(*)::BIGINT AS total_transactions,
    COALESCE(SUM(t.amount_paid), 0)::NUMERIC(24, 4) AS total_volume_paid,
    COUNT(*) FILTER (WHERE t.is_laundering = 1)::BIGINT AS labeled_laundering_count,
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

-- 3.Least-privilege roles: ringwatch_analyst & ringwatch_admin
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ringwatch_analyst') THEN
        CREATE ROLE ringwatch_analyst NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ringwatch_admin') THEN
        CREATE ROLE ringwatch_admin NOLOGIN;
    END IF;
END;
$$;

GRANT USAGE ON SCHEMA public TO ringwatch_analyst, ringwatch_admin;

-- Analyst: read operational data, update/create cases & ring reviews, append audit rows ONLY
GRANT SELECT ON banks, accounts, transactions, features, alerts, rings, ring_members, cases, model_runs, analyst_actions, mv_dashboard_dataset_summary
    TO ringwatch_analyst;
GRANT INSERT, UPDATE ON cases, alerts, rings TO ringwatch_analyst;
GRANT INSERT ON analyst_actions TO ringwatch_analyst;
GRANT USAGE, SELECT ON SEQUENCE analyst_actions_action_id_seq TO ringwatch_analyst;

-- Admin: full operational privileges, still bound by append-only trigger on analyst_actions
GRANT SELECT, INSERT, UPDATE, DELETE ON banks, accounts, transactions, features, alerts, rings, ring_members, cases, model_runs
    TO ringwatch_admin;
GRANT SELECT, INSERT ON analyst_actions TO ringwatch_admin;
GRANT SELECT ON mv_dashboard_dataset_summary TO ringwatch_admin;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ringwatch_admin;
