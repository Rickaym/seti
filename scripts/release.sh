# shellcheck shell=bash
# Release installs for scripts/upgrade.sh: check, upgrade and roll back between unpacked releases
# in <dir>/releases, with <dir>/current linking the one that runs. Needs lib.sh and upgrade.sh.

RELEASE_TREE="$(cd "$SETI_ROOT" && pwd -P)"
INSTALL_BASE="$(dirname "$(dirname "$RELEASE_TREE")")"
RELEASES="${INSTALL_BASE}/releases"
CURRENT="${INSTALL_BASE}/current"
PREVIOUS_FILE="${INSTALL_BASE}/previous"

release_repo() { release_field repository "$RELEASE_TREE"; }

# Before the switch nothing has changed, so a failed step only stops.
upgrade_failed() { die "$1" 'Seti keeps running the release it ran.'; }

# The newest published version, or nothing when none is published.
published_version() {
  local url tag
  url="$(curl -fsSLI --retry 3 -o /dev/null -w '%{url_effective}' "$(release_repo)/releases/latest")" ||
    die 'Could not reach the releases page.' "$(release_repo)/releases"
  tag="${url##*/}"
  [[ ! $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || printf '%s' "${tag#v}"
}

# The newest migration the database has applied; empty when it cannot be read.
applied_schema() {
  (cd / && psql -XAtq -d "$(database_url)" -c 'SELECT COALESCE(MAX(version), 0) FROM schema_migration' 2>/dev/null) ||
    true
}

# True when the release in the given tree runs on the database as it is now.
schema_fits() {
  local tree=$1 db
  db="$(applied_schema)"
  if [[ -z $db ]]; then
    [[ "$(release_field schema "$tree")" == "$(release_field schema "$RELEASE_TREE")" ]]
    return
  fi
  [[ $db -le "$(release_field schema "$tree")" ]]
}

# Points <dir>/current at a release in one rename, so nothing ever sees it missing.
switch_to() {
  local target link
  target="releases/$(basename "$1")"
  link="${INSTALL_BASE}/.current.$$"
  ln -sfn "$target" "$link"
  if ! mv -f -T "$link" "$CURRENT" 2>/dev/null; then
    rm -f "$link"
    ln -sfn "$target" "$CURRENT"
  fi
}

install_tree() {
  local tree=$1 log="${SETI_HOME_DIR}/upgrade.log"
  if ! release_dependencies "$tree" >"$log" 2>&1; then
    tail -n 30 "$log" >&2
    return 1
  fi
  if unit_enabled seti-ea.service || [[ -d "${RELEASE_TREE}/ea/.venv" ]]; then
    (cd "$tree" && uv sync --project ea --locked --quiet && uv run --project ea --frozen python -m seti_ea.models) \
      >>"$log" 2>&1 || return 1
  fi
}

prune_releases() {
  local kept=("$(basename "$RELEASE_TREE")")
  [[ ! -r $PREVIOUS_FILE ]] || kept+=("$(<"$PREVIOUS_FILE")")
  (cd "$CURRENT" && pnpm --silent --dir server run release-prune "$RELEASES" "${kept[@]}") | while IFS= read -r line; do
    note "$line"
  done
}

dump_lines() {
  [[ -z $DUMP ]] || restore_lines "$DUMP"
}

# The newest dump upgrade took while Seti $1 ran, or nothing.
newest_dump() {
  find "$DUMP_DIR" -maxdepth 1 -name "seti-*-${1}.pgdump" -type f 2>/dev/null | sort -r | head -n 1
}

# Dies saying the database has migrations Seti $1 lacks, and how to restore a dump and run $2.
migrated_past() {
  local dump line lines=()
  dump="$(newest_dump "$1")"
  while IFS= read -r line; do lines+=("$line"); done < <(restore_lines "${dump:-${DUMP_DIR}/<dump>}" "$2")
  die "Seti ${1} does not know migrations the database has." "${lines[@]}"
}

# After a failed start: go back when the old release fits the database, else stop and say how.
recover() {
  local tree=$1 target=$2 why=${3:-did not become healthy} from
  from="$(release_field version "$tree")"
  if schema_fits "$tree"; then
    warn "Seti ${target} ${why}; going back to ${from}"
    switch_to "$tree"
    refresh_units
    restart_units || true
    health_check 180 >/dev/null || warn "Seti ${from} is not healthy either: see seti doctor"
    die "Upgrade to ${target} failed; Seti ${from} runs again." 'See why with: seti logs'
  fi
  printf '%s\n' "$(basename "$tree")" >"$PREVIOUS_FILE"
  local lines=("It applied database migrations Seti ${from} does not know, so it stays on ${target}."
    'See why it failed with: seti logs')
  while IFS= read -r line; do lines+=("$line"); done < <(dump_lines)
  die "Seti ${target} ${why}." "${lines[@]}"
}

release_check() {
  local from latest notes
  from="$(release_field version "$RELEASE_TREE")"
  latest="$(published_version)"
  printf 'Installed  %s\nLatest     %s\n' "$from" "${latest:-none published}"
  if [[ -z $latest || $latest == "$from" ]]; then
    printf 'Seti is up to date.\n'
    return 0
  fi
  notes="$(mktemp)"
  if curl -fsSL --retry 3 -o "$notes" "$(release_repo)/raw/v${latest}/CHANGELOG.md"; then
    (cd "$RELEASE_TREE" && pnpm --silent --dir server run release pending "$from" "$latest" "$notes")
  else
    warn "could not read the changelog of ${latest}; see $(release_repo)/releases"
  fi
  rm -f "$notes"
  printf 'Upgrade with: seti upgrade\n'
}

release_upgrade() {
  local target=$1 from tree
  from="$(release_field version "$RELEASE_TREE")"
  [[ -n $target ]] || target="$(published_version)"
  [[ -n $target ]] || die 'No Seti release is published yet.'
  if [[ $target == "$from" && $FORCE -eq 0 ]]; then
    ok "Seti ${from} is installed already"
    exit 0
  fi
  step "Fetching Seti ${target}"
  tree="$(SETI_REPO="$(release_repo).git" SETI_DIR="$INSTALL_BASE" SETI_UPGRADE_VERIFIED="$VERIFIED_FILE" \
    bash "${RELEASE_TREE}/scripts/install.sh" --download-only --version "$target")"
  ok "unpacked ${tree}"
  step 'Installing its dependencies'
  install_tree "$tree" || die "Installing Seti ${target} failed; Seti ${from} keeps running." \
    "the output is in ${SETI_HOME_DIR}/upgrade.log"
  ok 'installed'
  if [[ $FORCE -eq 0 ]] && ! schema_fits "$tree"; then
    migrated_past "$target" "seti upgrade --version ${target} --force"
  fi
  [[ $BACKUP -eq 0 ]] || backup "$from"
  wait_for_idle "$tree"
  switch_to "$tree"
  refresh_units
  [[ $RESTART -eq 0 ]] || step 'Restarting'
  if [[ $RESTART -eq 0 ]] || ! restart_units; then
    printf '%s\n' "$(basename "$RELEASE_TREE")" >"$PREVIOUS_FILE"
    ok "Seti ${target} is in place; restart Seti to run it"
    return 0
  fi
  step 'Checking that it runs'
  health_check 180 || recover "$RELEASE_TREE" "$target"
  launch_canary upgrade || recover "$RELEASE_TREE" "$target" 'could not start an agent in its sandbox'
  printf '%s\n' "$(basename "$RELEASE_TREE")" >"$PREVIOUS_FILE"
  ok "Seti ${target} runs"
  step 'Tidying old releases'
  prune_releases
}

release_rollback() {
  local name tree to from
  [[ -r $PREVIOUS_FILE ]] || die 'No earlier release is recorded, so there is nothing to roll back to.'
  name="$(<"$PREVIOUS_FILE")"
  tree="${RELEASES}/${name}"
  [[ -f "${tree}/release.json" ]] || die "${tree} is gone." 'Install a version with: seti upgrade --version <x.y.z>'
  to="$(release_field version "$tree")"
  from="$(release_field version "$RELEASE_TREE")"
  if [[ $FORCE -eq 0 ]] && ! schema_fits "$tree"; then
    migrated_past "$to" 'seti rollback --force'
  fi
  wait_for_idle "$tree"
  switch_to "$tree"
  printf '%s\n' "$(basename "$RELEASE_TREE")" >"$PREVIOUS_FILE"
  refresh_units
  if ! restart_units; then
    ok "Seti ${to} is in place; restart Seti to run it"
    return 0
  fi
  health_check 180 || die "Seti ${to} did not become healthy." 'See why with: seti logs'
  ok "Seti ${to} runs again; seti upgrade --version ${from} returns to ${from}"
}

# Runs the release mode of upgrade.sh: --check, --rollback, or an upgrade to --version or the latest.
release_main() {
  SETI_ROOT=$CURRENT
  [[ -z $REF_ARG ]] || die '--ref moves a git checkout; this install runs releases.' 'Use --version <x.y.z>.'
  if [[ $CHECK -eq 1 ]]; then
    release_check
  elif [[ $ROLLBACK -eq 1 ]]; then
    release_rollback
  else
    release_upgrade "$VERSION_ARG"
  fi
}
