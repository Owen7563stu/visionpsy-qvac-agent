#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODEL_DIR="${VISIONPSY_MODEL_DIR:-$ROOT/models/VisionPsy2-850M-GGUF}"
LM_FILE="$MODEL_DIR/VisionPsy2-850M-q4_k_m-imat.gguf"
MMPROJ_FILE="$MODEL_DIR/mmproj-VisionPsy2-850M-q8.gguf"
PORT="${VISIONPSY_PORT:-18080}"

if [[ ! -f "$LM_FILE" || ! -f "$MMPROJ_FILE" ]]; then
  echo "Missing GGUF files in $MODEL_DIR. Run 'npm run setup:models' first." >&2
  exit 1
fi

exec llama-server \
  -m "$LM_FILE" \
  --mmproj "$MMPROJ_FILE" \
  --alias "VisionPsy2-850M" \
  -c 16384 \
  -ngl 99 \
  --image-min-tokens 1024 \
  --image-max-tokens 4096 \
  --jinja \
  --chat-template-kwargs '{"enable_thinking":false}' \
  --host 127.0.0.1 \
  --port "$PORT"
