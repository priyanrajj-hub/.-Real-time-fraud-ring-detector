-- Time-respecting recursive CTE for multi-hop money trails.
-- Parameters ($1..$6):
--   $1 dataset_id        (TEXT)
--   $2 start_account_id  (BIGINT)
--   $3 window_start      (TIMESTAMPTZ)
--   $4 window_end        (TIMESTAMPTZ)
--   $5 min_amount        (NUMERIC)
--   $6 max_depth         (INTEGER, e.g. 4)

WITH RECURSIVE money_trail AS (
    SELECT
        t.tx_id,
        t.from_account_id,
        t.to_account_id,
        t.event_ts,
        t.amount_paid,
        t.payment_currency,
        t.payment_format,
        t.is_laundering,
        1 AS hop_depth,
        ARRAY[t.from_account_id, t.to_account_id] AS account_path,
        ARRAY[t.tx_id] AS tx_path
    FROM transactions t
    WHERE t.dataset_id = $1
      AND t.from_account_id = $2
      AND t.event_ts >= $3
      AND t.event_ts <= $4
      AND t.amount_paid >= $5

    UNION ALL

    SELECT
        nxt.tx_id,
        nxt.from_account_id,
        nxt.to_account_id,
        nxt.event_ts,
        nxt.amount_paid,
        nxt.payment_currency,
        nxt.payment_format,
        nxt.is_laundering,
        mt.hop_depth + 1 AS hop_depth,
        mt.account_path || nxt.to_account_id,
        mt.tx_path || nxt.tx_id
    FROM money_trail mt
    JOIN transactions nxt
      ON nxt.dataset_id = $1
     AND nxt.from_account_id = mt.to_account_id
     AND nxt.event_ts >= mt.event_ts
     AND nxt.event_ts <= $4
     AND nxt.amount_paid >= $5
    WHERE mt.hop_depth < $6
      AND NOT (nxt.to_account_id = ANY(mt.account_path))
)
SELECT
    mt.hop_depth,
    mt.tx_id,
    fa.external_account_id AS from_account,
    ta.external_account_id AS to_account,
    mt.event_ts,
    mt.amount_paid,
    mt.payment_currency,
    mt.payment_format,
    mt.is_laundering,
    mt.account_path,
    mt.tx_path
FROM money_trail mt
JOIN accounts fa ON fa.account_id = mt.from_account_id
JOIN accounts ta ON ta.account_id = mt.to_account_id
ORDER BY mt.hop_depth ASC, mt.event_ts ASC
LIMIT 500;
