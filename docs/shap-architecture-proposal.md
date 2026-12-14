# Proposal: Alert-Only SHAP Explanations Alongside Rust ONNX Scoring

## Problem
In Phase 3/4, the Rust streaming scorer (`ringwatch-scorer`) runs LightGBM inference via `ort` (ONNX Runtime). ONNX graphs exported from LightGBM compute predicted probabilities (`predict_proba`) but **do not compute TreeSHAP values**. Computing SHAP inside the Rust per-transaction hot path would either require re-implementing TreeSHAP in Rust (high risk of numerical drift from `shap`) or calling Python for all 5M+ events (prohibitive latency/GIL overhead).

## Proposed Architecture: Dual-Layer Explainability (Fast Rust Rules + Alert-Only Python SHAP Sidecar)

1. **Hot Path — 100% of Transfers (`ringwatch-scorer`, Rust + `ort`):**
   - Computes exact causal transaction + temporal-graph features and scores via LightGBM ONNX (`ort`).
   - Only when `risk_score >= threshold` (typically `< 1–2%` of transfers) does it open an `alert` and `case` inside PostgreSQL.
   - Immediately populates deterministic **structural & rule reasons** in `alerts.reasons_json` (e.g., `"3-hop directed cycle within 4.2h"`, `"24h fan-out = 7 counterparties"`, `"Amount = $48,200 (4.1x 7d sender median)"`), with `"shap_status": "pending"`.

2. **Alert-Only SHAP Path — Flagged Alerts Only (`ringwatch-explainer`, Python FastAPI + `shap.TreeExplainer`):**
   - Loads the exact LightGBM model file (`model.txt` matching `model_runs.artifact_sha256`) once at startup (~100 MB RAM).
   - Triggered **only for created alerts** via one of two zero-waste hooks:
     - **Primary (Async Enricher):** Immediately after `ringwatch-scorer` commits an alert (or via a lightweight background poll of `alerts WHERE reasons_json->>'shap_status' = 'pending'`), it POSTs the persisted causal feature vector from `features` to `POST /explain` (`ringwatch-explainer`).
     - **Fallback (On-Demand in `ringwatch-api`):** If an analyst opens an alert whose `shap_status` is still `pending`, `ringwatch-api` calls `ringwatch-explainer` synchronously, caches the resulting top-5 SHAP contributors into `alerts.reasons_json`, and returns them.
   - Outputs top-K positive and negative TreeSHAP log-odds contributions (`feature_name`, `feature_value`, `shap_value`, plain-language template) plus base value, summing cleanly with `sum(shap_values) + base_value == raw_margin`.

## Why This Design
- **Latency:** 98–99% of legitimate transfers pay zero SHAP overhead; per-event Rust scoring stays sub-millisecond/low-millisecond.
- **Exactness & Parity:** Explanations use `shap.TreeExplainer` directly on the same causal feature vector stored in PostgreSQL `features` (validated by Phase 3 Python-vs-Rust parity tests).
- **Resource Fit (7.6 GiB RAM host):** Explainer stays ~100–200 MB RSS and runs only on alerts, not 5M rows.
- **Resilience:** If the Python explainer is down, alerts still appear immediately in the queue with deterministic DAA graph & threshold reasons (`"shap_status": "unavailable"`), never blocking detection.

*Awaiting user review/approval of this architecture before Phase 3 implementation.*
