# RingWatch — Real-Time Fraud Ring Detection Platform

**Live App:** [ringwatch-aml.vercel.app](https://ringwatch-aml.vercel.app)

## What is RingWatch? (In Simple Words)

Think of how criminals try to hide stolen money: instead of making one huge, obvious transfer, they **split it into small payments** and pass it around through a group of accounts (in circles, chains, or spreading out and gathering back together). If you look at just **one** payment alone, it looks totally normal.

**RingWatch is like a smart helper for bank investigators:**
1. **Watches the connections:** It maps who sends money to whom over time so hidden groups ("fraud rings") become easy to see.
2. **Flags risky transfers:** A machine-learning model scores each transaction using only past information (never peeking into the future).
3. **Explains the "why":** For every alert, it shows a simple visual picture of the connected transactions, the money trail, and the main reasons the model flagged it.
4. **Leaves the decision to humans:** An investigator reviews the alert and clicks **Confirm Suspicious** or **Dismiss** with a written note, saving a permanent record that cannot be edited or deleted. RingWatch **never blocks accounts or accuses anyone on its own**.

*(Also built to stay lightweight on a laptop: big raw datasets are summarized into tiny KB Markdown/JSON files and cleaned up after use, keeping the repo just a few MB.)*

---

RingWatch implements this with temporal graph algorithms (DAA), a 3NF partitioned PostgreSQL 17 schema (DBMS), causal LightGBM scoring with alert-only TreeSHAP explanations (ML), and an interactive React + TypeScript + Cytoscape analyst dashboard.

> **Decision Support Only:** RingWatch assists human AML analysts; it never blocks accounts or accuses anyone automatically. Simulated replays are labeled explicitly on screen.

## Datasets (Strictly Separate, Never Merged)

| Dataset | Label | Source & Licence | Status |
|---|---|---|---|
| **Elliptic++** | **REAL** | [git-disl/EllipticPlusPlus](https://github.com/git-disl/EllipticPlusPlus) · [Google Drive](https://drive.google.com/drive/folders/1MRPXz79Lu_JGLlJ21MDfML44dKN9R08l?usp=sharing) · [KDD '23](https://doi.org/10.1145/3580305.3599803) (citation requested; repo `license` unset) | **Validated & compacted** (`203,769` txs / `234,355` edges; `class=3` stored as SQL `NULL`, never treated as licit) |
| **IBM AML (`HI-Small`)** | **SYNTHETIC** | [Kaggle](https://www.kaggle.com/datasets/ealtman2019/ibm-transactions-for-anti-money-laundering-aml) · [IBM/AML-Data](https://github.com/IBM/AML-Data) (CDLA-Sharing-1.0) · [AMLworld](https://arxiv.org/abs/2306.16424) | Pipeline ready (pending Kaggle credentials in `.env`) |

## Measured Real-Data Highlights (Elliptic++, `REAL`)

Full report: [docs/daily-data-summary-2026-12-14.md](docs/daily-data-summary-2026-12-14.md)

### Chronological Split (`train 1..30`, `val 31..38`, `test 39..49`) — Leakage Test `max_diff = 0.0`

| Model | Features | Val Thr | PR-AUC | Precision | Recall | F1 | P@100 | Alerts/10k (Lbl) | Alerts/10k (Unk) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Rule-Based Baseline | fee_rate + log_btc + deg | 0.2600 | 0.0421 | 0.0537 | 0.8703 | 0.1011 | 0.0000 | 9,401.6 | 8,754.6 |
| Logistic Regression | 110 local tx features | 0.8700 | 0.1666 | 0.2295 | 0.6639 | 0.3411 | 0.0200 | 1,677.0 | 3,257.8 |
| LightGBM (Local Only) | 110 local tx features | 0.7600 | 0.6790 | 0.7482 | 0.5927 | 0.6615 | 1.0000 | 459.3 | 1,076.7 |
| LightGBM (Local + Causal Graph) | 110 local + 12 DAA graph | 0.7900 | 0.6766 | 0.7919 | 0.5732 | 0.6650 | 1.0000 | 419.7 | 855.8 |
| LightGBM (Local + Vendor 1-Hop Agg) | 110 local + 72 Elliptic++ agg | 0.8400 | 0.7067 | 0.9085 | 0.6234 | 0.7395 | 1.0000 | 397.8 | 732.7 |

### PostgreSQL 17 Real-Data Verification (`elliptic_pp_tx`, `234,355` rows)
- **Idempotent COPY Load:** Run 1 inserted `234,355` rows in `28.99s` (`49` ordinal daily partitions); Run 2 inserted **`0` rows** in `14.51s`.
- **Label Audit:** `3,371` illicit (`1`), `49,827` licit (`0`), `181,157` unknown (`NULL`), `555` missing `total_BTC` edges tagged `BTC_TX_FLOW_MISSING_VAL`.
- **`EXPLAIN (ANALYZE, BUFFERS)`:** `2.446 ms` / `319` buffer hits (Seq Scan + Sort) → **`0.225 ms` / `5` buffer hits** (`idx_tx_from_ts` + partition pruning, **10.9× faster**, **63.8× fewer buffer reads**).

## 1-Day Storage Hygiene Policy
Laptop storage stays minimal (KB / small MB): raw CSVs (`670 MB`) are summarized into [docs/daily-data-summary-2026-12-14.md](docs/daily-data-summary-2026-12-14.md) (`6.7 KB`) + `web/public/data/ringwatch_digest.json` (`172.3 KB`) via `data/scripts/compact_to_markdown.py`, and purged after processing or after 24 hours. Heavy local caches (`target/`, `.venv/`, `node_modules/`) are gitignored and rebuildable anytime from committed lockfiles (`crates/Cargo.lock`, `ml/uv.lock`, `web/package-lock.json`).

## Docs
- [docs/er-diagram.md](docs/er-diagram.md) — 3NF schema, ER diagram, partitioning, roles & audit log
- [docs/shap-architecture-proposal.md](docs/shap-architecture-proposal.md) — alert-only SHAP sidecar alongside Rust ONNX scoring
- [docs/daily-data-summary-2026-12-14.md](docs/daily-data-summary-2026-12-14.md) — compacted real Elliptic++ daily report
- [data/README.md](data/README.md) — dataset schemas, links, licences & provenance rules
