#!/usr/bin/env bash
# Usage: scripts/ci-fetch.sh <url> <sha256> <file>; a cached <file> is kept only if it verifies.
set -euo pipefail

url="$1"
sha="$2"
file="$3"

verify() { printf '%s  %s\n' "$sha" "$file" | sha256sum -c --status -; }

if [[ -f "$file" ]] && verify; then
  echo "Using the cached $(basename "$file"), checksum verified"
  exit 0
fi

mkdir -p "$(dirname "$file")"
rm -f "$file"
curl -sSfL --retry 5 --retry-all-errors --retry-max-time 600 --connect-timeout 20 --max-time 120 \
  -o "$file" "$url"
if ! verify; then
  rm -f "$file"
  echo "::error::$(basename "$file") from $url does not match the pinned SHA-256" >&2
  exit 1
fi
echo "Downloaded $(basename "$file"), checksum verified"
