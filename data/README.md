# RingWatch Datasets

All raw datasets are excluded from Git (`.gitignore`) and must never be committed. Every UI screen, API response, and benchmark table strictly labels each dataset as **SYNTHETIC** or **REAL**, and the two datasets are **never merged**.

## 1. Primary Dataset — IBM AML (**SYNTHETIC**)
- **Kaggle:** https://www.kaggle.com/datasets/ealtman2019/ibm-transactions-for-anti-money-laundering-aml
- **Docs & Licence:** https://github.com/IBM/AML-Data (Repo: Apache-2.0; Data: **CDLA-Sharing-1.0**)
- **Method Paper:** *Realistic Synthetic Financial Transactions for Anti-Money Laundering Models* (AMLworld), https://arxiv.org/abs/2306.16424
- **MVP Scope:** `HI-Small_Trans.csv` and `HI-Small_Patterns.txt` (`LI-Small` is a stretch goal).
- **Schema (11 columns, positional):** `Timestamp`, `From Bank`, `Account` (sender), `To Bank`, `Account.1` (receiver), `Amount Received`, `Receiving Currency`, `Amount Paid`, `Payment Currency`, `Payment Format`, `Is Laundering` (`0`/`1`).
- **Download:** Requires Kaggle API credentials (`KAGGLE_USERNAME` and `KAGGLE_KEY` in `.env` or `~/.kaggle/kaggle.json`). Run `bash data/scripts/fetch_ibm_aml.sh`.

## 2. Validation Dataset — Elliptic++ (**REAL**)
- **Repository:** https://github.com/git-disl/EllipticPlusPlus
- **Dataset Download Link (official README):** https://drive.google.com/drive/folders/1MRPXz79Lu_JGLlJ21MDfML44dKN9R08l?usp=sharing
- **Paper:** Elmougy & Liu (KDD '23), https://doi.org/10.1145/3580305.3599803
- **Licence Note:** Repository `license` metadata is unset; cite the KDD '23 paper and keep raw CSVs local only.
- **Guardrails:**
  - `class = 3` (`unknown`) is **never** treated as licit (`class = 2`); stored as SQL `NULL` in `transactions.is_laundering`.
  - Missing `total_BTC` values (`965` rows in `txs_features.csv`) are tagged explicitly with `payment_format = 'BTC_TX_FLOW_MISSING_VAL'`, and amounts use `NUMERIC(24, 8)` satoshi precision.
  - Public CSV provides ordinal `Time step` `1..49` rather than UTC block timestamps; `ringwatch-loader load-elliptic` maps step `k` to deterministic ordinal partition dates `2015-01-01 + (k - 1) days` purely for range-partition bucketing.
  - `wallets_features.csv` lifetime/full-history columns (`last_block_appeared_in`, `lifetime_in_blocks`, `total_txs`, etc.) leak future timesteps and must be excluded or recomputed strictly from `Time step <= t`.
- **Download:** Run `bash data/scripts/fetch_elliptic_pp.sh` (or download individual files via positional `gdown <file_id>` — `gdown 6.5.2` removed `--id`).
