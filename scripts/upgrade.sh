#!/usr/bin/env bash
# Upgrades Seti: a release install to another release, or a clone to a newer commit; backs up the
# database, restarts, checks health and rolls back. seti upgrade and seti rollback run it.
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: seti upgrade [--version <x.y.z>] [--check] [--no-backup] [--no-restart] [--force]
       seti rollback [--force]
       scripts/upgrade.sh [--ref <ref>] [--no-backup] [--no-restart] [--force]   (a git clone)

A release install downloads the new release beside the running one and verifies it, installs its
dependencies, dumps the database to SETI_HOME/pg-dumps (keeping the newest 10), points
<dir>/current at it, restarts seti.service and seti-ea.service when they run, and waits for the
health check and the launch canary, which starts the runtime in the sandbox of one idle agent of
each sandbox shape. A clone fetches and builds the new commit instead. A separate node
(seti-node.service) restarts only when what it runs changed. Seti applies database migrations
itself when it starts, and a migration that ran is never undone: when either check fails,
the previous version comes back only if it knows every migration in the database; otherwise
Seti stays on the new version and the message says how to restore the dump. A release install
keeps the last 3 releases for seti rollback.

Options:
  --version <x.y.z>  the release to move to (default the latest)
  --check            print the installed and latest release and the upgrade notes between them
  --rollback         go back to the release that ran before (seti rollback)
  --ref <ref>        a clone: what to upgrade to (default origin/main)
  --no-backup        skip the database dump
  --wait-idle <sec>  defer a disruptive restart if agents remain busy after this many seconds
  --no-restart       install only; restart Seti yourself
  --force            reinstall the same version, upgrade a clone with local changes, or roll
                     back past migrations after you restored the dump
  -h, --help         show this help
USAGE
}

# shellcheck source=scripts/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

REF=origin/main
REF_ARG=''
VERSION_ARG=''
CHECK=0
ROLLBACK=0
BACKUP=1
RESTART=1
WAIT_IDLE=''
FORCE=0
while [[ $# -gt 0 ]]; do
  case $1 in
    --ref) REF=$2; REF_ARG=$2; shift ;;
    --version) VERSION_ARG=$2; shift ;;
    --check) CHECK=1 ;;
    --rollback) ROLLBACK=1 ;;
    --no-backup) BACKUP=0 ;;
    --wait-idle)
      [[ ${2:-} =~ ^[0-9]+$ ]] || die 'Expected --wait-idle <seconds>'
      WAIT_IDLE=$2; shift ;;
    --no-restart) RESTART=0 ;;
    --force) FORCE=1 ;;
    -h | --help) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

DUMP_DIR="${SETI_HOME_DIR}/pg-dumps"
# Where Update wants install.sh alone to say how it checked the download; nothing else sees it.
VERIFIED_FILE=${SETI_UPGRADE_VERIFIED:-}
unset SETI_UPGRADE_VERIFIED
DUMPS_KEPT=10
cd "$SETI_ROOT"

need_node
have pnpm || die 'pnpm is not on PATH.' 'corepack enable pnpm'

# Moves the checkout to a commit: fast-forwards a branch, or moves a detached HEAD.
move_to() {
  if git symbolic-ref -q HEAD >/dev/null; then
    git merge --quiet --ff-only "$1"
  else
    git checkout --quiet --detach "$1"
  fi
}

ea_in_use() { unit_enabled seti-ea.service || [[ -d ea/.venv ]]; }

install_and_build() {
  local log="${SETI_HOME_DIR}/upgrade.log"
  if ! { pnpm install --frozen-lockfile && pnpm build; } >"$log" 2>&1; then
    tail -n 30 "$log" >&2
    warn "pnpm install or pnpm build failed; the full output is in ${log}"
    return 1
  fi
  if ea_in_use; then
    uv sync --project ea --locked --quiet || return 1
  fi
}

# Rewrites the units the installer wrote, so they follow changes to deploy/; leaves others alone.
refresh_units() {
  local unit refreshed=0
  systemd_user || return 0
  for unit in seti.service seti-node.service seti-ea.service; do
    if unit_ours "$unit"; then
      render_unit "$unit" >/dev/null
      refreshed=1
    fi
  done
  [[ $refreshed -eq 0 ]] || systemctl --user daemon-reload
}

# Inspect before switching a release or restarting a clone. A control-only restart on
# an unchanged split node can proceed while work continues on that node.
wait_for_idle() {
  local target=$1 recorded="${SETI_HOME_DIR}/run/node.build"
  [[ -n $WAIT_IDLE && $RESTART -eq 1 ]] || return 0
  if [[ $(setting SETI_NODE) == split && -s $recorded ]] &&
     systemctl --user is-active --quiet seti-node.service &&
     [[ $(<"$recorded") == "$(node_build_id "$target")" ]]; then
    return 0
  fi
  bash "${SETI_ROOT}/scripts/wait-for-idle.sh" "$WAIT_IDLE" || exit $?
}

# A split Seti's node restarts only when what it runs changed, since its restart cuts turns.
restart_node() {
  local recorded="${SETI_HOME_DIR}/run/node.build" running=''
  unit_enabled seti-node.service || return 0
  [[ ! -r $recorded ]] || running="$(<"$recorded")"
  if [[ $running == "$(node_build_id "$SETI_ROOT")" ]]; then
    ok 'the node runs this build already; its turns go on'
    return 0
  fi
  systemctl --user restart seti-node.service
}

restart_units() {
  local units=()
  unit_enabled seti.service && units+=(seti.service)
  unit_enabled seti-ea.service && units+=(seti-ea.service)
  if [[ ${#units[@]} -eq 0 ]]; then
    return 1
  fi
  restart_node
  systemctl --user restart "${units[@]}"
}

# What a failed step before the restart does; a release install replaces it in release.sh.
upgrade_failed() { roll_back "$1"; }

# Puts the previous commit back, rebuilds it, and restarts it when Seti was restarted.
roll_back() {
  local reason=$1
  warn "${reason}; rolling back to ${PREVIOUS:0:12}"
  git checkout --quiet --detach "$PREVIOUS"
  if [[ -n $BRANCH ]]; then
    git checkout --quiet -B "$BRANCH" "$PREVIOUS"
  fi
  install_and_build || die 'The previous version did not build either.' 'pnpm install && pnpm build'
  refresh_units
  if [[ $RESTARTED -eq 1 ]]; then
    restart_units
    health_check 180 >/dev/null || warn 'the previous version is not healthy either: see pnpm seti:doctor'
  fi
  local lines=("Seti runs ${PREVIOUS:0:12} again.")
  if [[ -n $DUMP ]]; then
    lines+=('If the new version changed the database, restore the dump taken first.')
    while IFS= read -r line; do lines+=("$line"); done < <(restore_lines "$DUMP" 'systemctl --user start seti.service seti-ea.service')
  fi
  die "Upgrade to ${TARGET:0:12} failed." "${lines[@]}"
}

fetch_target() {
  step 'Fetching'
  if [[ $FORCE -eq 0 ]] && ! { git diff --quiet && git diff --cached --quiet; }; then
    die 'This checkout has local changes.' 'commit or stash them, or pass --force'
  fi
  PREVIOUS="$(git rev-parse HEAD)"
  BRANCH="$(git symbolic-ref -q --short HEAD || true)"
  git fetch --quiet origin
  TARGET="$(git rev-parse "${REF}^{commit}")"
  if [[ $TARGET == "$PREVIOUS" && $FORCE -eq 0 ]]; then
    ok "already at ${TARGET:0:12}"
    exit 0
  fi
  if [[ $TARGET != "$PREVIOUS" ]] && ! git merge-base --is-ancestor "$PREVIOUS" "$TARGET"; then
    [[ $FORCE -eq 1 ]] || die "${REF} does not contain the running commit ${PREVIOUS:0:12}." \
      'pass --force to move to it anyway'
  fi
  ok "${PREVIOUS:0:12} -> ${TARGET:0:12}"
}

# Dumps the database to a file named after the version that ran before ($1).
backup() {
  step 'Backing up the database'
  local url
  url="$(database_url)"
  have pg_dump || upgrade_failed 'pg_dump is missing (sudo apt-get install postgresql-client, or pass --no-backup)'
  (umask 077 && mkdir -p "$DUMP_DIR")
  DUMP="${DUMP_DIR}/seti-$(date -u +%Y%m%dT%H%M%SZ)-${1:0:12}.pgdump"
  if (umask 077 && pg_dump -Fc -d "$url" -f "$DUMP" 2>/dev/null); then
    ok "dumped to ${DUMP}"
    find "$DUMP_DIR" -maxdepth 1 -name 'seti-*-*.pgdump' -type f | sort -r | tail -n "+$((DUMPS_KEPT + 1))" |
      while IFS= read -r old; do rm -f -- "$old"; done
    return 0
  fi
  rm -f -- "$DUMP"
  DUMP=''
  if (cd / && psql -XAtq -d "$url" -c 'SELECT 1' >/dev/null 2>&1); then
    upgrade_failed 'pg_dump could not dump the database'
  fi
  note 'no database yet; nothing to back up'
}

main() {
  if release_install "$SETI_ROOT"; then
    # shellcheck source=scripts/release.sh
    . "${SETI_ROOT}/scripts/release.sh"
    release_main
    return
  fi
  [[ -z $VERSION_ARG && $CHECK -eq 0 && $ROLLBACK -eq 0 ]] ||
    die 'This is a git clone; --version, --check and --rollback are for release installs.' 'Use --ref <ref>.'
  fetch_target
  RESTARTED=0
  DUMP=''
  step 'Installing and building'
  move_to "$TARGET" || git checkout --quiet --detach "$TARGET"
  install_and_build || roll_back 'the build failed'
  ok 'built'
  refresh_units
  [[ $BACKUP -eq 0 ]] || backup "$PREVIOUS"
  if [[ $RESTART -eq 0 ]]; then
    ok "built ${TARGET:0:12}; restart Seti to run it"
    return 0
  fi
  wait_for_idle "$SETI_ROOT"
  step 'Restarting'
  if restart_units; then
    RESTARTED=1
    health_check 180 || roll_back 'the health check failed'
    launch_canary upgrade || roll_back 'no agent could start in its sandbox'
    ok "Seti runs ${TARGET:0:12}"
  else
    ok "built ${TARGET:0:12}; no systemd unit runs Seti here, so restart scripts/start.sh yourself"
  fi
}

main
