#!/usr/bin/env bash
set -euo pipefail

DATABASE_URL="${1:-${DATABASE_URL:-postgres://ringwatch:ringwatch_dev_change_me@127.0.0.1:5434/ringwatch}}"

if command -v psql >/dev/null 2>&1; then
  SAMPLE_ACCOUNT=$(psql "$DATABASE_URL" -Atc "SELECT from_account_id FROM transactions WHERE is_laundering = 1 LIMIT 1;" || true)
  if [[ -z "$SAMPLE_ACCOUNT" ]]; then
    SAMPLE_ACCOUNT=$(psql "$DATABASE_URL" -Atc "SELECT from_account_id FROM transactions LIMIT 1;" || echo "1")
  fi
  WIN_START=$(psql "$DATABASE_URL" -Atc "SELECT date_trunc('day', MIN(event_ts)) FROM transactions;" || echo "2022-09-01 00:00:00+00")
  WIN_END=$(psql "$DATABASE_URL" -Atc "SELECT date_trunc('day', MIN(event_ts)) + interval '2 days' FROM transactions;" || echo "2022-09-03 00:00:00+00")
  DATASET_ID=$(psql "$DATABASE_URL" -Atc "SELECT dataset_id FROM transactions LIMIT 1;" || echo "ibm_aml_hi_small")
  psql "$DATABASE_URL" \
    -v dataset_id="$DATASET_ID" \
    -v sample_account_id="$SAMPLE_ACCOUNT" \
    -v win_start="$WIN_START" \
    -v win_end="$WIN_END" \
    -f "$(dirname "$0")/explain_queries.sql"
else
  echo "psql not installed locally; running via ringwatch-loader bench-sql..."
  cd "$(dirname "$0")/../../crates"
  "${HOME}/.cargo/bin/cargo" run --release -p ringwatch-loader -- bench-sql --database-url "$DATABASE_URL"
fi
