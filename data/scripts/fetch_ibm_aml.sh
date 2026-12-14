#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT_DIR="${ROOT_DIR}/data/raw/ibm_aml"
mkdir -p "$OUT_DIR"

if [[ -f "${ROOT_DIR}/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${ROOT_DIR}/.env"
  set +a
fi

if [[ ! -f "${HOME}/.kaggle/kaggle.json" ]] && { [[ -z "${KAGGLE_USERNAME:-}" ]] || [[ -z "${KAGGLE_KEY:-}" ]]; }; then
  echo "ERROR: Kaggle credentials missing." >&2
  echo "Set KAGGLE_USERNAME and KAGGLE_KEY in .env (or create ~/.kaggle/kaggle.json) to download IBM AML." >&2
  echo "Dataset page: https://www.kaggle.com/datasets/ealtman2019/ibm-transactions-for-anti-money-laundering-aml" >&2
  exit 1
fi

UV_BIN="${UV_BIN:-${HOME}/.local/bin/uv}"
DATASET="ealtman2019/ibm-transactions-for-anti-money-laundering-aml"
FILES=("HI-Small_Trans.csv" "HI-Small_Patterns.txt")

if [[ "${INCLUDE_LI_SMALL:-0}" == "1" ]]; then
  FILES+=("LI-Small_Trans.csv" "LI-Small_Patterns.txt")
fi

for f in "${FILES[@]}"; do
  if [[ -f "${OUT_DIR}/${f}" ]]; then
    echo "Already present: ${OUT_DIR}/${f}"
    continue
  fi
  echo "Downloading ${f} from ${DATASET}..."
  (cd "${ROOT_DIR}/ml" && "$UV_BIN" run kaggle datasets download -d "$DATASET" -f "$f" -p "$OUT_DIR" --unzip)
done

ls -lh "$OUT_DIR"
