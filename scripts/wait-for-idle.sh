#!/usr/bin/env bash
# Read-only preflight for a deployment that could interrupt turns.
set -euo pipefail
# shellcheck source=scripts/lib.sh
. "$(dirname "$0")/lib.sh"
timeout=${1:-0}
[[ $timeout =~ ^[0-9]+$ ]] || { echo 'Expected a timeout in seconds' >&2; exit 2; }
port="$(setting SETI_PORT)"
[[ -z $port || $port =~ ^[0-9]+$ ]] || { echo 'Invalid SETI_PORT' >&2; exit 1; }
token="$(credentials_dir)/local-token-user"
[[ -s $token ]] || { echo 'Cannot inspect work without the local user token' >&2; exit 1; }
busy() {
  printf 'header = "Authorization: Bearer %s"\n' "$(tr -d '\n' < "$token")" |
    curl --disable --noproxy '*' --silent --show-error --fail --max-time 10 --config - "http://127.0.0.1:${port:-3006}/api/tasks" |
    node -e '
      const {data} = JSON.parse(require("node:fs").readFileSync(0, "utf8"))
      if (!Array.isArray(data)) process.exit(1)
      console.log(data.filter(t => {
        if (!["idle","running","error","stopped","interrupted","waiting"].includes(t.status) || !Array.isArray(t.running_subtasks)) process.exit(1)
        if (t.background_work !== undefined && (!Number.isSafeInteger(t.background_work) || t.background_work < 0)) process.exit(1)
        return t.status === "running" || t.running_subtasks.length || t.background_work > 0
      }).length)'
}
deadline=$((SECONDS + 10#$timeout))
while true; do
  count="$(busy)" || { echo 'Cannot verify agent activity. Deployment deferred.' >&2; exit 1; }
  [[ $count == 0 ]] && exit 0
  if (( SECONDS >= deadline )); then
    echo "Deployment deferred. $count agents still have work." >&2
    exit 75
  fi
  remaining=$((deadline - SECONDS))
  sleep "$((remaining < 5 ? remaining : 5))"
done
