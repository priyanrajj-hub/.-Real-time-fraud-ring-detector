-- EXPLAIN ANALYZE queries comparing sequential scan vs indexed + partition-pruned execution
\echo '=== Q1: Account time-window outgoing transfers (partition pruning + idx_tx_from_ts) ==='
EXPLAIN (ANALYZE, BUFFERS)
SELECT tx_id, to_account_id, event_ts, amount_paid, payment_format
FROM transactions
WHERE dataset_id = :'dataset_id'
  AND from_account_id = :sample_account_id
  AND event_ts >= :'win_start'::TIMESTAMPTZ
  AND event_ts < :'win_end'::TIMESTAMPTZ
ORDER BY event_ts DESC
LIMIT 50;

\echo '=== Q2: Partial index scan for labeled laundering events in a 24h window ==='
EXPLAIN (ANALYZE, BUFFERS)
SELECT tx_id, from_account_id, to_account_id, event_ts, amount_paid
FROM transactions
WHERE dataset_id = :'dataset_id'
  AND is_laundering = 1
  AND event_ts >= :'win_start'::TIMESTAMPTZ
  AND event_ts < :'win_end'::TIMESTAMPTZ
ORDER BY event_ts ASC
LIMIT 100;

\echo '=== Q3: Recursive CTE money trail (depth <= 4) ==='
EXPLAIN (ANALYZE, BUFFERS)
WITH RECURSIVE money_trail AS (
    SELECT
        t.tx_id,
        t.from_account_id,
        t.to_account_id,
        t.event_ts,
        t.amount_paid,
        1 AS hop_depth,
        ARRAY[t.from_account_id, t.to_account_id] AS account_path
    FROM transactions t
    WHERE t.dataset_id = :'dataset_id'
      AND t.from_account_id = :sample_account_id
      AND t.event_ts >= :'win_start'::TIMESTAMPTZ
      AND t.event_ts < :'win_end'::TIMESTAMPTZ
      AND t.amount_paid >= 100
    UNION ALL
    SELECT
        nxt.tx_id,
        nxt.from_account_id,
        nxt.to_account_id,
        nxt.event_ts,
        nxt.amount_paid,
        mt.hop_depth + 1,
        mt.account_path || nxt.to_account_id
    FROM money_trail mt
    JOIN transactions nxt
      ON nxt.dataset_id = :'dataset_id'
     AND nxt.from_account_id = mt.to_account_id
     AND nxt.event_ts >= mt.event_ts
     AND nxt.event_ts < :'win_end'::TIMESTAMPTZ
     AND nxt.amount_paid >= 100
    WHERE mt.hop_depth < 4
      AND NOT (nxt.to_account_id = ANY(mt.account_path))
)
SELECT * FROM money_trail LIMIT 200;
