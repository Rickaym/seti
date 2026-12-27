#!/usr/bin/env bash
set -euo pipefail
: "${COVERBAY_KEY_ID:?set COVERBAY_KEY_ID}"
: "${COVERBAY_KEY_SECRET:?set COVERBAY_KEY_SECRET}"
curl -fsS -u "$COVERBAY_KEY_ID:$COVERBAY_KEY_SECRET" \
  --data-binary @coverage/report.json \
  "https://api.coverbay.example/v1/projects/stock-sync/reports"
