#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT_DIR="${ROOT_DIR}/data/raw/elliptic_pp"
mkdir -p "$OUT_DIR"

UV_BIN="${UV_BIN:-${HOME}/.local/bin/uv}"
FOLDER_URL="https://drive.google.com/drive/folders/1MRPXz79Lu_JGLlJ21MDfML44dKN9R08l?usp=sharing"

echo "Downloading Elliptic++ (REAL) from official Google Drive folder..."
(cd "${ROOT_DIR}/ml" && "$UV_BIN" run gdown --folder "$FOLDER_URL" -O "$OUT_DIR" --remaining-ok)
ls -lh "$OUT_DIR"
