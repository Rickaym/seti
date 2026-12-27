#!/usr/bin/env bash
# Usage: scripts/ci-postgres.sh <container>; stops a throwaway test database from syncing to disk.
set -euo pipefail

container="$1"
query() { docker exec "$container" psql --username postgres --tuples-only --no-align --set ON_ERROR_STOP=1 "$@"; }

query --quiet --command 'ALTER SYSTEM SET fsync = off' --command 'ALTER SYSTEM SET full_page_writes = off'
query --command 'SELECT pg_reload_conf()' >/dev/null
for _ in $(seq 1 50); do
  if [[ $(query --command 'SHOW fsync') == off ]]; then
    exit 0
  fi
  sleep 0.2
done
echo 'the test database still syncs to disk' >&2
exit 1
