#!/usr/bin/env bash
# Usage: scripts/ci-changes.sh <base> <head>; prints <job group>=true|false for the change's files.
set -euo pipefail

base="$1"
head="$2"

EVERYTHING='^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig[^/]*\.json|\.nvmrc|\.npmrc)$|^\.github/|^shared/|^scripts/(ci-[^/]*|install-steps\.sh)$'
STATIC_ONLY='^(docs|site)/|^(CLAUDE|CONTRIBUTING|README|SECURITY|CHANGELOG)\.md$|^(LICENSE|\.dockerignore|\.editorconfig|\.gitleaks\.toml|\.prettierrc\.json|\.prettierignore)$'
declare -A AREAS=(
  [node]='^(server|ui|e2e|packages|mods|scripts|eslint)/|^(eslint|commitlint)\.config\.js$|^(knip\.json|\.gitignore)$'
  [server]='^(server|ui|packages|mods|scripts|eslint|deploy|ea/src|e2e/fixtures)/|^(docs/mods\.md|CHANGELOG\.md|ea/pyproject\.toml|eslint\.config\.js)$'
  [e2e]='^(server|ui|e2e|packages|mods)/|^scripts/build-demo\.mjs$|^android/app/src/main/res/'
  [ea]='^ea/'
  [android]='^android/'
  [archive]='^(server|ui|packages|mods|scripts|deploy|ea|docs)/|^(CHANGELOG|README|SECURITY)\.md$|^LICENSE$'
  [install]='^(server|packages|mods|scripts|deploy|ea)/|^CHANGELOG\.md$'
  [shapes]='^server/src/(store/|pg\.ts$|db-catalog\.ts$|db-shape|migrations-on-shapes)|^server/test/db-shapes/|^server/vitest\.config\.ts$'
)
VERSIONED=(server archive install)

files=""
if [[ -n $base ]] && git cat-file -e "$base^{commit}" 2>/dev/null; then
  files="$(git diff --name-only "$base...$head")"
fi
if [[ -n $files ]]; then
  printf 'changed: %s\n' "${files//$'\n'/$'\nchanged: '}" >&2
fi

matches() { grep -E "$1" <<<"$files" || true; }

# A release changes only the version line of package.json, which builds nothing new.
version_only() {
  local lines
  lines="$(git diff -U0 "$base...$head" -- package.json | grep -E '^[-+]' | grep -vE '^(\+\+\+|---) ')"
  [[ -n $lines ]] && ! grep -vqE '^[-+]  "version": "[^"]*",$' <<<"$lines"
}

everything=false
versioned=false
if [[ -z $files ]]; then
  everything=true
elif grep -qx 'package.json' <<<"$files" && version_only; then
  versioned=true
  files="$(grep -vx 'package.json' <<<"$files" || true)"
fi
if [[ $everything == false && -n $(matches "$EVERYTHING") ]]; then
  everything=true
fi

known="$STATIC_ONLY"
for group in "${!AREAS[@]}"; do
  known="$known|${AREAS[$group]}"
done
if [[ -n $files && -n $(grep -vE "$known" <<<"$files" || true) ]]; then
  everything=true
fi

for group in node server e2e ea android archive install shapes; do
  on=$everything
  if [[ -n $files && -n $(matches "${AREAS[$group]}") ]]; then
    on=true
  fi
  if [[ $versioned == true && " ${VERSIONED[*]} " == *" $group "* ]]; then
    on=true
  fi
  printf '%s=%s\n' "$group" "$on"
done
