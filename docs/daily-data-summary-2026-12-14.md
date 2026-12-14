# RingWatch Daily Real-Data Summary — 2026-12-14

> **Dataset Classification: `REAL`** — Elliptic++ Bitcoin Transaction Graph ([git-disl/EllipticPlusPlus](https://github.com/git-disl/EllipticPlusPlus) · [Google Drive](https://drive.google.com/drive/folders/1MRPXz79Lu_JGLlJ21MDfML44dKN9R08l?usp=sharing) · [KDD '23](https://doi.org/10.1145/3580305.3599803)).
> Generated at `2026-12-14T11:55:46.090358+00:00`. **Raw CSVs (`670 MB`) are compacted into this Markdown report and `172.3 KB` JSON digest for the Vercel dashboard so laptop storage stays minimal.**

## 1. Dataset Provenance & Quality Checks
- **Nodes (transactions):** `203,769` · **Edges (money flow):** `234,355` · **Time steps:** `49`
- **Labels:** Illicit (`class=1`): `4,545` · Licit (`class=2`): `42,019` · Unknown (`class=3`, **stored as NULL, never treated as licit**): `157,205`
- **Missing `total_BTC`:** `965` rows (tagged `BTC_TX_FLOW_MISSING_VAL` in Postgres)
- **Edge step directionality:** same-step `234,355`, forward-step `0`, backward-step `0` (excluded from causal graph features)
- **IBM AML (`SYNTHETIC`):** Kept strictly separate (not merged); pending Kaggle credentials in `.env`.

## 2. Leakage Verification
- **Automated cutoff test (`step <= 30`):** **PASSED** (`max_feature_diff = 0.0`) after removing all edges touching `step > 30`.
- **Unknown label guardrail:** `class = 3` excluded from training/thresholding/PR-AUC; unlabeled alert volume reported separately.

## 3. Chronological ML Evaluation & Ablation (`train 1..30`, `val 31..38`, `test 39..49`)
Train labeled: `26,905` (2,954 illicit) · Val labeled: `7,292` (874 illicit) · Test labeled: `12,367` (717 illicit) · Test unknown: `37,040`.

| Model | Features | Val Thr | PR-AUC | Precision | Recall | F1 | P@100 | Alerts/10k (Labeled) | Alerts/10k (Unknown) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Rule-Based Baseline | fee_rate + log_btc + deg | 0.2600 | **0.0421** | 0.0537 | 0.8703 | 0.1011 | 0.0000 | 9401.6 | 8754.6 |
| Logistic Regression | 110 local tx features | 0.8700 | **0.1666** | 0.2295 | 0.6639 | 0.3411 | 0.0200 | 1677.0 | 3257.8 |
| LightGBM (Local Only) | 110 local tx features | 0.7600 | **0.6790** | 0.7482 | 0.5927 | 0.6615 | 1.0000 | 459.3 | 1076.7 |
| LightGBM (Local + Causal Graph) | 110 local + 12 DAA graph | 0.7900 | **0.6766** | 0.7919 | 0.5732 | 0.6650 | 1.0000 | 419.7 | 855.8 |
| LightGBM (Local + Vendor 1-Hop Agg) | 110 local + 72 Elliptic++ agg | 0.8400 | **0.7067** | 0.9085 | 0.6234 | 0.7395 | 1.0000 | 397.8 | 732.7 |

## 4. DAA Graph Algorithms (Real Graph Measurements)

| Algorithm | Time | Space | Measured Output |
|---|---|---|---|
| Directed Temporal Multigraph (adjacency list) | `O(V + E)` | `O(V + E)` | 203,769 nodes, 234,355 edges built in 1899.3 ms |
| Tarjan SCC (iterative, full graph) | `O(V + E)` | `O(V)` | 91.0 ms | 203,769 SCCs | 0 non-trivial (max size 1) |
| Union-Find (path compression + rank, rebuild/window) | `O(E · α(V))` | `O(V)` | 84.5 ms full | p50/p99 step 7.60/58.39 ms | 49 components (max 7,880) |
| Time-Respecting Cycle Detection (len ≤ 4, per step) | `O(V · d^(L-1))` | `O(L)` | p50/p99 step 1.59/11.71 ms | 0 cycles found |
| Fan-In / Fan-Out Sliding Window (deg ≥ 5) | `O(1) amortized / edge` | `O(V)` | 4,396 fan-in hubs | 2,695 fan-out hubs |
| BFS Money-Trail Tracer (depth ≤ 4, amount filter) | `O(V_sub + E_sub)` | `O(V_sub)` | Verified on real flagged alert subgraphs below |

## 5. Phase 1 PostgreSQL 17 Real-Data Verification
- **Run 1 (`load-elliptic`):** `234,355` read → `234,355` inserted in `28.99s` (`49` ordinal daily partitions created)
- **Run 2 (idempotency):** `234,355` read → `0` inserted (`234,355` skipped) in `14.51s`
- **SQL provenance audit:** `3,371` illicit (`1`), `49,827` licit (`0`), `181,157` unknown (`NULL`), `555` missing-BTC edges
- **`EXPLAIN (ANALYZE, BUFFERS)`:** `2.446 ms` / `319` buffer hits (Seq Scan + Sort) → **`0.225 ms` / `5` buffer hits** (`idx_tx_from_ts` + partition pruning, **10.9× faster**, **63.8× fewer buffer reads**)

## 6. Per-Time-Step Distribution (All 49 Steps)

| Step | Split | Total | Illicit (1) | Licit (2) | Unknown (3) | BTC Volume |
|---:|---|---:|---:|---:|---:|---:|
| 01 | train | 7,880 | 17 | 2,130 | 5,733 | 141,154.60 |
| 02 | train | 4,544 | 18 | 1,099 | 3,427 | 43,120.95 |
| 03 | train | 6,621 | 11 | 1,268 | 5,342 | 431,054.03 |
| 04 | train | 5,693 | 30 | 1,410 | 4,253 | 64,511.17 |
| 05 | train | 6,803 | 8 | 1,874 | 4,921 | 241,585.97 |
| 06 | train | 4,328 | 5 | 480 | 3,843 | 498,899.79 |
| 07 | train | 6,048 | 102 | 1,101 | 4,845 | 225,994.40 |
| 08 | train | 4,457 | 67 | 1,098 | 3,292 | 68,122.68 |
| 09 | train | 4,996 | 248 | 530 | 4,218 | 126,743.44 |
| 10 | train | 6,727 | 18 | 954 | 5,755 | 209,098.07 |
| 11 | train | 4,296 | 131 | 565 | 3,600 | 61,230.52 |
| 12 | train | 2,047 | 16 | 490 | 1,541 | 58,015.96 |
| 13 | train | 4,528 | 291 | 518 | 3,719 | 29,341.53 |
| 14 | train | 2,022 | 43 | 374 | 1,605 | 36,216.77 |
| 15 | train | 3,639 | 147 | 471 | 3,021 | 63,845.64 |
| 16 | train | 2,975 | 128 | 402 | 2,445 | 110,795.73 |
| 17 | train | 3,385 | 99 | 712 | 2,574 | 34,230.33 |
| 18 | train | 1,976 | 52 | 337 | 1,587 | 127,620.90 |
| 19 | train | 3,506 | 80 | 665 | 2,761 | 49,788.86 |
| 20 | train | 4,291 | 260 | 640 | 3,391 | 32,987.59 |
| 21 | train | 3,537 | 100 | 541 | 2,896 | 25,822.00 |
| 22 | train | 5,894 | 158 | 1,605 | 4,131 | 85,709.93 |
| 23 | train | 4,165 | 53 | 1,134 | 2,978 | 58,628.01 |
| 24 | train | 4,592 | 137 | 989 | 3,466 | 470,839.26 |
| 25 | train | 2,314 | 118 | 476 | 1,720 | 20,730.95 |
| 26 | train | 2,523 | 96 | 421 | 2,006 | 94,974.37 |
| 27 | train | 1,089 | 24 | 182 | 883 | 3,247.53 |
| 28 | train | 1,653 | 85 | 199 | 1,369 | 26,137.24 |
| 29 | train | 4,275 | 329 | 845 | 3,101 | 376,780.60 |
| 30 | train | 2,483 | 83 | 441 | 1,959 | 37,494.68 |
| 31 | val | 2,816 | 106 | 604 | 2,106 | 23,095.83 |
| 32 | val | 4,525 | 342 | 981 | 3,202 | 112,563.97 |
| 33 | val | 3,151 | 23 | 418 | 2,710 | 54,942.00 |
| 34 | val | 2,486 | 37 | 478 | 1,971 | 44,948.52 |
| 35 | val | 5,507 | 182 | 1,159 | 4,166 | 209,984.72 |
| 36 | val | 6,393 | 33 | 1,675 | 4,685 | 105,175.42 |
| 37 | val | 3,306 | 40 | 458 | 2,808 | 143,252.79 |
| 38 | val | 2,891 | 111 | 645 | 2,135 | 75,249.28 |
| 39 | test | 2,760 | 81 | 1,102 | 1,577 | 90,886.12 |
| 40 | test | 4,481 | 112 | 1,099 | 3,270 | 108,788.52 |
| 41 | test | 5,342 | 116 | 1,016 | 4,210 | 91,063.31 |
| 42 | test | 7,140 | 239 | 1,915 | 4,986 | 116,551.67 |
| 43 | test | 5,063 | 24 | 1,346 | 3,693 | 84,972.18 |
| 44 | test | 4,975 | 24 | 1,567 | 3,384 | 105,902.77 |
| 45 | test | 5,598 | 5 | 1,216 | 4,377 | 164,038.82 |
| 46 | test | 3,519 | 2 | 710 | 2,807 | 47,087.03 |
| 47 | test | 5,121 | 22 | 824 | 4,275 | 99,398.04 |
| 48 | test | 2,954 | 36 | 435 | 2,483 | 27,979.53 |
| 49 | test | 2,454 | 56 | 420 | 1,978 | 25,542.68 |
