#!/usr/bin/env bash
# Installs Seti for the current user from a release, or repairs or upgrades an install.
# Everything runs from main on the last line, so a download cut short runs nothing.
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: install.sh [options]
       curl -fsSL https://github.com/rickaym/seti/releases/latest/download/install.sh | bash

Downloads the latest Seti release (or --version), checks it against its SHA256SUMS and, when gh is
installed and signed in, its build attestation, and says which it checked. It unpacks it into
<dir>/releases, links it as <dir>/current, checks this machine, installs what Seti needs, writes
its settings and secrets, runs it as a systemd user service and puts the seti command on PATH.
Run it again to repair an install or move it to another version. It asks before every change
outside your home directory, uses sudo only for system packages, and never prints a secret.

Options:
  --version <x.y.z>     install this release instead of the latest
  --channel main        install from the main branch with git and build on this machine
  --dir <path>          where Seti lives (default ~/seti)
  --ref <ref>           with --channel main: the branch or tag to clone (default main)
  --database-url <url>  use this PostgreSQL database instead of a local one
  --port <port>         port Seti listens on at 127.0.0.1 (default 3006)
  --service             install and start the systemd user units without asking
  --no-service          do not install units; start Seti with scripts/start.sh instead
  --with-ea             also set up the Executive Assistant (voice and chat)
  --with-redis          also set up Seti's own Redis cache (Linux, needs sudo)
  --split-node          run agents in a separate node unit, so a restart of Seti keeps their turns
  --no-system           never use sudo; report what is missing instead
  --download-only       with --version: download, verify and unpack the release, then stop
  --dry-run             print what the installer would do, then stop
  -y, --yes             accept every default without asking
  -h, --help            show this help

Environment: SETI_HOME (default ~/.seti), SETI_REPO (default the GitHub repository), NO_COLOR.
USAGE
}

defaults() {
  INSTALL_DIR="${SETI_DIR:-${HOME}/seti}"
  SETI_REPO="${SETI_REPO:-https://github.com/rickaym/seti.git}"
  SETI_REF="${SETI_REF:-main}"
  VERSION=''
  CHANNEL=release
  DOWNLOAD_ONLY=0
  DRY_RUN=0
  DATABASE_URL_ARG=''
  PORT_ARG=''
  SERVICE=ask
  WITH_EA=ask
  WITH_REDIS=ask
  SPLIT_NODE=0
  NO_SYSTEM=0
  ASSUME_YES=0
}

parse_args() {
  while [[ $# -gt 0 ]]; do
    case $1 in
      --version) VERSION=${2:?--version needs a version such as 1.2.3}; shift ;;
      --channel) CHANNEL=${2:?--channel needs release or main}; shift ;;
      --from-git) CHANNEL=main ;;
      --dir) INSTALL_DIR=${2:?--dir needs a path}; shift ;;
      --ref) SETI_REF=${2:?--ref needs a branch or tag}; CHANNEL=main; shift ;;
      --database-url) DATABASE_URL_ARG=${2:?--database-url needs a URL}; shift ;;
      --port) PORT_ARG=${2:?--port needs a number}; shift ;;
      --service) SERVICE=yes ;;
      --no-service) SERVICE=no ;;
      --with-ea) WITH_EA=yes ;;
      --with-redis) WITH_REDIS=yes ;;
      --split-node) SPLIT_NODE=1 ;;
      --no-system) NO_SYSTEM=1 ;;
      --download-only) DOWNLOAD_ONLY=1 ;;
      --dry-run) DRY_RUN=1 ;;
      -y | --yes) ASSUME_YES=1 ;;
      -h | --help) usage; exit 0 ;;
      *) printf 'Unknown option: %s\n\n' "$1" >&2; usage >&2; exit 2 ;;
    esac
    shift
  done
  case $CHANNEL in
    release | main) ;;
    *) fail "--channel is release or main, not ${CHANNEL}." ;;
  esac
  if [[ -n $VERSION && ! $VERSION =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    fail "--version takes a version such as 1.2.3, not ${VERSION}."
  fi
  if [[ $DOWNLOAD_ONLY -eq 1 && -z $VERSION ]]; then
    fail '--download-only needs --version.'
  fi
}

say() { printf '%s\n' "$*" >&2; }

fail() {
  printf 'install.sh: %s\n' "$1" >&2
  shift
  local line
  for line in "$@"; do
    printf '  %s\n' "$line" >&2
  done
  exit 1
}

need() { command -v "$1" >/dev/null 2>&1 || fail "Seti's installer needs $1." "$2"; }

# Says plainly when this machine cannot run Seti, before anything is downloaded.
check_machine() {
  case "$(uname -s)" in
    Linux | Darwin) ;;
    *) fail "Seti does not run on $(uname -s); use Linux (Ubuntu 24.04 is the reference)." ;;
  esac
  case "$(uname -m)" in
    x86_64 | amd64 | aarch64 | arm64) ;;
    *) fail "Seti does not run on $(uname -m) processors; use x86_64 or arm64." ;;
  esac
  [[ $(id -u) -ne 0 ]] || fail 'Run the installer as the user Seti should run as, not root.' \
    'It asks for sudo itself, only to install system packages.'
}

# The repository's web address, which every release URL starts with.
release_url() {
  local repo="${SETI_REPO%.git}"
  printf '%s' "${repo%/}"
}

# The newest release's version, or nothing when none is published yet.
latest_version() {
  local url tag
  url="$(curl -fsSLI --retry 3 -o /dev/null -w '%{url_effective}' "$(release_url)/releases/latest")" ||
    fail "Could not reach $(release_url)/releases/latest."
  tag="${url##*/}"
  [[ ! $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || printf '%s' "${tag#v}"
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

# Records how the download was checked in the file Update named, the one place that reads it.
record_verified() {
  [[ -z ${SETI_UPGRADE_VERIFIED:-} ]] || (umask 077 && printf '%s\n' "$1" >"$SETI_UPGRADE_VERIFIED")
}

# Why gh cannot check the build attestation here; empty when it can.
attest_gap() {
  local slug
  slug="$(release_url)"
  if [[ ${slug#https://github.com/} == "$slug" ]]; then
    printf 'the release is not on GitHub'
  elif ! command -v gh >/dev/null 2>&1; then
    printf 'gh is not installed'
  elif ! gh auth status >/dev/null 2>&1; then
    printf 'gh is not signed in (gh auth login)'
  fi
}

# Says in one line how the archive was verified and records the same result for Update; fails,
# recording nothing, when its build attestation does not match.
attest() {
  local file=$1 slug gap
  gap="$(attest_gap)"
  if [[ -n $gap ]]; then
    say "Verified by checksum only: ${gap}, so the build attestation was not checked."
    record_verified checksum
    return 0
  fi
  slug="$(release_url)"
  slug="${slug#https://github.com/}"
  gh attestation verify "$file" --repo "$slug" >/dev/null ||
    fail "The build attestation of $(basename "$file") does not match ${slug}." 'Nothing was installed.'
  say 'Verified by checksum and build attestation.'
  record_verified attestation
}

# Downloads, verifies and unpacks a release into <dir>/releases/seti-<version>; prints that path.
fetch_release() {
  local version=$1 name="seti-$1" releases="${INSTALL_DIR}/releases" url file expected='' hash entry unpack
  if [[ -f "${releases}/${name}/release.json" ]]; then
    say "Seti ${version} is unpacked already; it was verified when it was downloaded."
    record_verified earlier
    printf '%s\n' "${releases}/${name}"
    return 0
  fi
  need curl 'sudo apt-get install curl'
  need tar 'sudo apt-get install tar'
  url="$(release_url)/releases/download/v${version}"
  mkdir -p "${releases}/.download"
  file="${releases}/.download/${name}.tar.gz"
  say "Downloading ${url}/${name}.tar.gz"
  curl -fsSL --retry 3 -o "$file" "${url}/${name}.tar.gz" || fail "Could not download Seti ${version}."
  curl -fsSL --retry 3 -o "${file}.sums" "${url}/SHA256SUMS" || fail "Could not download SHA256SUMS of ${version}."
  while read -r hash entry; do
    [[ $entry != "${name}.tar.gz" ]] || expected=$hash
  done <"${file}.sums"
  if [[ -z $expected || "$(sha256_of "$file")" != "$expected" ]]; then
    rm -f "$file" "${file}.sums"
    fail "The download of Seti ${version} does not match its SHA256SUMS." 'Nothing was installed; try again.'
  fi
  attest "$file"
  unpack="$(mktemp -d "${releases}/.unpack.XXXXXX")"
  tar -xzf "$file" -C "$unpack"
  [[ -f "${unpack}/${name}/release.json" ]] || fail "The archive of Seti ${version} holds no ${name}/release.json."
  mv "${unpack}/${name}" "${releases}/${name}"
  rmdir "$unpack"
  rm -f "$file" "${file}.sums"
  printf '%s\n' "${releases}/${name}"
}

plan() {
  say 'Seti installer'
  say "  Will    $1"
  say "  Then    check system packages, Node.js, pnpm and PostgreSQL, write settings to ${SETI_HOME:-~/.seti},"
  say '          run Seti as a systemd user service and put the seti command in ~/.local/bin'
  if [[ ${#ORIGINAL_ARGS[@]} -gt 0 ]]; then
    say "  With    ${ORIGINAL_ARGS[*]}"
  fi
}

# Asks once before changing anything; --yes, or no terminal, takes yes.
go_ahead() {
  local reply
  [[ $DRY_RUN -eq 0 ]] || exit 0
  if [[ $ASSUME_YES -eq 1 ]] || ! { : </dev/tty; } 2>/dev/null; then
    return 0
  fi
  printf 'Go ahead? [Y/n] ' >/dev/tty
  read -r reply </dev/tty || reply=''
  case ${reply:-y} in
    [Yy]*) return 0 ;;
    *) fail 'Stopped; nothing was changed.' ;;
  esac
}

# The main branch: clone it (or use the clone there), then run the installer it contains.
git_bootstrap() {
  if [[ -e "${INSTALL_DIR}/.git" ]]; then
    plan "repair the Seti clone in ${INSTALL_DIR}"
  else
    plan "clone ${SETI_REPO} (${SETI_REF}) into ${INSTALL_DIR} and build it on this machine"
  fi
  go_ahead
  if ! command -v git >/dev/null 2>&1; then
    if [[ $NO_SYSTEM -eq 0 ]] && command -v apt-get >/dev/null 2>&1 && command -v sudo >/dev/null 2>&1; then
      sudo apt-get update -qq </dev/null >/dev/null
      sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git ca-certificates </dev/null >/dev/null
    else
      fail 'Seti needs git: install it (sudo apt-get install git, or xcode-select --install) and retry.'
    fi
  fi
  if [[ ! -e "${INSTALL_DIR}/.git" ]]; then
    git clone --quiet --branch "$SETI_REF" "$SETI_REPO" "$INSTALL_DIR" </dev/null
  fi
  exec bash "${INSTALL_DIR}/scripts/install.sh" ${ORIGINAL_ARGS[@]+"${ORIGINAL_ARGS[@]}"}
}

# A release: fetch it beside any installed one, switch an install with seti upgrade, then repair.
bootstrap() {
  check_machine
  if [[ $CHANNEL == main || -e "${INSTALL_DIR}/.git" ]]; then
    git_bootstrap
  fi
  need curl 'sudo apt-get install curl'
  local version=${VERSION:-} current="${INSTALL_DIR}/current"
  [[ -n $version ]] || version="$(latest_version)"
  if [[ -z $version ]]; then
    say 'No Seti release is published yet, so this installs from the main branch.'
    git_bootstrap
  fi
  if [[ -L $current ]]; then
    plan "move the Seti in ${INSTALL_DIR} to ${version} with seti upgrade, then repair it"
    go_ahead
    "${current}/scripts/upgrade.sh" --version "$version"
  else
    plan "install Seti ${version} from $(release_url)/releases into ${INSTALL_DIR}"
    go_ahead
    fetch_release "$version" >/dev/null
    ln -s "releases/seti-${version}" "$current"
  fi
  exec bash "${current}/scripts/install.sh" ${ORIGINAL_ARGS[@]+"${ORIGINAL_ARGS[@]}"}
}

# The installer inside a release or a clone: set this machine up to run that tree.
setup() {
  local here=$1
  # shellcheck source=scripts/lib.sh
  . "${here}/lib.sh"
  # shellcheck source=scripts/install-steps.sh
  . "${here}/install-steps.sh"
  if release_install "$SETI_ROOT" && [[ -n $VERSION && $VERSION != "$(release_field version)" ]]; then
    die "This is Seti $(release_field version)." "Move to ${VERSION} with: seti upgrade --version ${VERSION}"
  fi
  detect_platform
  system_packages
  container_prerequisites
  preview_packages
  sandbox
  node_toolchain
  claude_code
  database
  redis_cache
  build
  seti_command
  credentials
  settings_file
  service
  assistant
  finish
}

main() {
  defaults
  ORIGINAL_ARGS=("$@")
  parse_args "$@"
  if [[ $DOWNLOAD_ONLY -eq 1 ]]; then
    fetch_release "$VERSION"
    return 0
  fi
  local self="${BASH_SOURCE[0]:-}" here=''
  [[ -z $self ]] || here="$(cd "$(dirname "$self")" && pwd)"
  if [[ -n $here && -f "${here}/lib.sh" && -f "${here}/install-steps.sh" ]]; then
    setup "$here"
  else
    bootstrap
  fi
}

main "$@"
