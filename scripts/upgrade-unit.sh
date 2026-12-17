#!/usr/bin/env bash
# Runs seti upgrade --version <x.y.z> for Update in About, in a unit of its own that outlives the
# restart, and leaves its output and exit status in SETI_HOME/upgrade for the restarted Seti.
set -uo pipefail

version=${1:-}
if [[ $# -ne 1 || ! $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  printf 'Usage: upgrade-unit.sh <x.y.z>\n' >&2
  exit 2
fi
dir="${SETI_HOME:-${HOME}/.seti}/upgrade"
(umask 077 && mkdir -p "$dir" && : >>"${dir}/log")
rm -f "${dir}/verified"
export SETI_UPGRADE_VERIFIED="${dir}/verified"
"$(dirname "${BASH_SOURCE[0]}")/upgrade.sh" --version "$version" >>"${dir}/log" 2>&1
code=$?
(umask 077 && printf '%s\n' "$code" >"${dir}/exit.tmp") && mv -f "${dir}/exit.tmp" "${dir}/exit"
exit "$code"
