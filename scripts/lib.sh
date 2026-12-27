# shellcheck shell=bash
# Shared helpers of scripts/install.sh and scripts/upgrade.sh; bash 3.2 compatible for macOS.

SETI_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SETI_HOME_DIR="${SETI_HOME:-${HOME}/.seti}"
NODE_MAJOR=24
export NVM_VERSION=v0.40.4
export npm_config_update_notifier=false COREPACK_ENABLE_DOWNLOAD_PROMPT=0
export PATH="${HOME}/.local/bin:${PATH}"

if [[ -t 1 && -z ${NO_COLOR:-} ]]; then
  C_BOLD=$'\033[1m' C_GREEN=$'\033[32m' C_YELLOW=$'\033[33m' C_RED=$'\033[31m' C_OFF=$'\033[0m'
else
  C_BOLD='' C_GREEN='' C_YELLOW='' C_RED='' C_OFF=''
fi

step() { printf '\n%s==> %s%s\n' "$C_BOLD" "$*" "$C_OFF"; }
ok() { printf '  %sok%s    %s\n' "$C_GREEN" "$C_OFF" "$*"; }
note() { printf '        %s\n' "$*"; }
WARNED=()
WARNED_FIX=()

# Prints a warning and its fix, and keeps both for the installer's closing lines.
warn() {
  printf '  %swarn%s  %s\n' "$C_YELLOW" "$C_OFF" "$1" >&2
  [[ -z ${2:-} ]] || printf '        fix: %s\n' "$2" >&2
  WARNED+=("$1")
  WARNED_FIX+=("${2:-}")
}
die() {
  printf '  %sFAIL%s  %s\n' "$C_RED" "$C_OFF" "$1" >&2
  shift
  local line
  for line in "$@"; do
    printf '        %s\n' "$line" >&2
  done
  exit 1
}

have() { command -v "$1" >/dev/null 2>&1; }

# True when the tree is an unpacked release archive rather than a git checkout.
release_install() { [[ -f "$1/release.json" ]]; }

# A field of the release.json in the given tree (default this one), such as version or schema.
release_field() {
  node -e 'process.stdout.write(String(require(process.argv[1])[process.argv[2]] ?? ""))' \
    "${2:-$SETI_ROOT}/release.json" "$1"
}

# Installs a release's production dependencies as its lockfile pins them, then builds only the
# native packages package.json allows, so no development tool's script runs. A retry replaces the
# release's own node_modules without asking, since Update runs this with no terminal to ask in.
release_dependencies() {
  local root=$1 builds=()
  read -r -a builds <<<"$(node -e '
    const pkg = require(process.argv[1])
    const dev = pkg.devDependencies ?? {}
    console.log(pkg.pnpm.onlyBuiltDependencies.filter((name) => !(name in dev)).join(" "))
  ' "${root}/package.json")"
  (cd "$root" && pnpm install --frozen-lockfile --prod --ignore-scripts --config.confirm-modules-purge=false &&
    pnpm rebuild -r "${builds[@]}")
}

# What a split Seti's node runs, as one id: its bundled code and the package files that pin it.
node_build_id() {
  local root=$1
  pnpm --silent --dir "${root}/server" run build-id "$root"
}

# The last value a variable has in an env file, unquoted; empty when absent.
env_value() {
  local file=$1 key=$2 line value=''
  [[ -r $file ]] || return 0
  while IFS= read -r line || [[ -n $line ]]; do
    line="${line#"${line%%[![:space:]]*}"}"
    line="${line#export }"
    case $line in
      "${key}="*) value="${line#*=}" ;;
      *) continue ;;
    esac
    if [[ ${#value} -ge 2 && (${value:0:1} == '"' || ${value:0:1} == "'") ]]; then
      value="${value:1:${#value}-2}"
    fi
  done <"$file"
  printf '%s' "$value"
}

# The setting from the environment, else from SETI_HOME/seti.env.
setting() {
  local key=$1 current
  eval "current=\${${key}:-}"
  if [[ -n $current ]]; then
    printf '%s' "$current"
  else
    env_value "${SETI_HOME_DIR}/seti.env" "$key"
  fi
}

# The directory of the Node the installed seti.service runs, which the installer recorded there.
recorded_node_dir() {
  local unit="${UNIT_DIR}/seti.service" line=''
  [[ -f $unit ]] || return 0
  line="$(grep -m 1 '^Environment=PATH=' "$unit" || true)"
  line="${line#Environment=PATH=}"
  printf '%s' "${line%%:*}"
}

# The bin directory of nvm's newest Node of the major Seti needs; empty when nvm has none.
nvm_node_dir() {
  local dir version minor patch key best='' best_key=-1
  for dir in "${NVM_DIR:-${HOME}/.nvm}/versions/node/v${NODE_MAJOR}."*; do
    [[ -x "${dir}/bin/node" ]] || continue
    version="${dir##*/v"${NODE_MAJOR}".}"
    minor="${version%%.*}" patch="${version#*.}"
    [[ $minor =~ ^[0-9]+$ && $patch =~ ^[0-9]+$ ]] || continue
    key=$((minor * 100000 + patch))
    if [[ $key -gt $best_key ]]; then
      best_key=$key best="${dir}/bin"
    fi
  done
  printf '%s' "$best"
}

# Where to look for Node, best first: the one seti.service records ($1), nvm's newest 24, then
# each node on PATH, which is searched only while no recorded Node exists.
node_dirs() {
  local recorded=$1 file
  printf '%s\n' "$recorded"
  nvm_node_dir
  printf '\n'
  [[ -z $recorded || ! -e "${recorded}/node" ]] || return 0
  while IFS= read -r file; do
    dirname "$file"
  done < <(type -ap node 2>/dev/null || true)
}

# The owner's uid and the permission bits of a path, following symlinks (GNU, else BSD stat).
owner_mode() {
  stat -L -c '%u %a' "$1" 2>/dev/null || stat -L -f '%u %Lp' "$1" 2>/dev/null || true
}

# Whether a folder is in the home but outside ~/.nvm and ~/.local/bin, where agents may write.
untrusted_place() {
  local dir=$1 home
  for home in "$HOME" "$(cd "$HOME" 2>/dev/null && pwd -P)"; do
    case "${dir}/" in
      "${home}/.nvm/"* | "${home}/.local/bin/") ;;
      "${home}/"*) return 0 ;;
    esac
  done
  return 1
}

# Why the node in folder $1 must not run, or nothing when it may. These scripts run outside any
# sandbox, so nothing is executed until its place, owner and modes pass.
node_distrust() {
  local dir=$1 real place what owner mode me
  real="$(readlink -f "${dir}/node" 2>/dev/null || true)"
  if [[ -z $real || ! -f $real ]]; then
    printf 'it does not resolve to a file'
    return 0
  fi
  if untrusted_place "$dir" || untrusted_place "$(dirname "$real")"; then
    printf 'it is not in a trusted place'
    return 0
  fi
  me="$(id -u)"
  for place in "$real" "$(dirname "$real")" "$dir"; do
    what='its folder'
    [[ $place != "$real" ]] || what='it'
    read -r owner mode <<<"$(owner_mode "$place")"
    if [[ ! $owner =~ ^[0-9]+$ || ! $mode =~ ^[0-7]+$ ]]; then
      printf '%s cannot be checked' "$what"
      return 0
    fi
    if [[ $owner != 0 && $owner != "$me" ]]; then
      printf '%s belongs to another user' "$what"
      return 0
    fi
    if (((8#$mode & 8#022) != 0)); then
      printf '%s can be written by others' "$what"
      return 0
    fi
  done
}

NODE_SEEN=()
NODE_NOTE=''

# Puts a usable Node first on PATH, preferring the install's own; returns 1 when there is none.
# NODE_SEEN lists each Node it passed over and why, for the message that explains it.
use_node() {
  local dir version major why recorded seen=':'
  NODE_SEEN=()
  NODE_NOTE=''
  recorded="$(recorded_node_dir)"
  if [[ -n $recorded && -e "${recorded}/node" ]]; then
    NODE_NOTE="PATH was not searched, since seti.service records ${recorded}/node."
  fi
  while IFS= read -r dir; do
    [[ -n $dir && $seen != *":${dir}:"* && -x "${dir}/node" ]] || continue
    seen="${seen}${dir}:"
    why="$(node_distrust "$dir")"
    if [[ -n $why ]]; then
      NODE_SEEN+=("Skipped ${dir}/node: ${why}")
      continue
    fi
    version="$("${dir}/node" --version 2>/dev/null || true)"
    version="${version#v}"
    major="${version%%.*}"
    if [[ $major =~ ^[0-9]+$ && $major -ge $NODE_MAJOR ]]; then
      export PATH="${dir}:${PATH}"
      return 0
    fi
    if [[ -n $version ]]; then
      NODE_SEEN+=("Found Node ${version} at ${dir}/node, older than ${NODE_MAJOR}")
    else
      NODE_SEEN+=("Found ${dir}/node, which does not run")
    fi
  done < <(node_dirs "$recorded")
  return 1
}

# Like use_node, but stops with each Node it found or skipped, where, and the command that fixes it.
need_node() {
  use_node && return 0
  local lines=() entry fix="bash ${SETI_ROOT}/scripts/install.sh, which installs it with nvm"
  if [[ ${#NODE_SEEN[@]} -eq 0 ]]; then
    lines+=('Found no node in seti.service, nvm or PATH.')
  fi
  for entry in ${NODE_SEEN[@]+"${NODE_SEEN[@]}"}; do
    lines+=("${entry}.")
  done
  [[ -z $NODE_NOTE ]] || lines+=("$NODE_NOTE")
  [[ ! -s "${NVM_DIR:-${HOME}/.nvm}/nvm.sh" ]] || fix="nvm install ${NODE_MAJOR}"
  die "Seti needs Node.js ${NODE_MAJOR}." "${lines[@]}" "Fix: ${fix}"
}

# The PostgreSQL database Seti uses, as the server computes it in server/src/config.ts.
database_url() {
  local url home
  url="$(setting SETI_DATABASE_URL)"
  if [[ -n $url ]]; then
    printf '%s' "$url"
    return
  fi
  home="${SETI_HOME_DIR%/}"
  [[ $home == /* ]] || home="${PWD}/${home}"
  if [[ $home == "${HOME}/.seti" ]]; then
    printf 'postgresql:///seti?host=/var/run/postgresql'
  else
    printf 'postgresql:///seti_%s?host=/var/run/postgresql' "$(printf '%s' "$home" | sha256 | cut -c1-12)"
  fi
}

# How to restore the dump $1 into a new database and swap it in, then run $2; the old one stays.
restore_lines() {
  local dump=${1:-'<dump>'} last=${2:-'seti rollback --force'} url name rest base query
  url="$(database_url)"
  if [[ ! $url =~ ^([a-z]+://[^/?]*)/([^?]+)(\?.*)?$ ]]; then
    printf '%s\n' "To go back, restore ${dump} into a new database as docs/setup.md (Upgrading) says."
    return 0
  fi
  base=${BASH_REMATCH[1]} name=${BASH_REMATCH[2]} query=${BASH_REMATCH[3]}
  rest="${name}_restored"
  printf '%s\n' \
    'To go back, stop Seti, restore the dump into a new database and swap it in:' \
    '  systemctl --user stop seti.service seti-ea.service' \
    "  psql -X -d '${url}' -c 'CREATE DATABASE \"${rest}\"'" \
    "  pg_restore --no-owner --single-transaction -d '${base}/${rest}${query}' ${dump}" \
    "  psql -X -d '${base}/postgres${query}' -c 'ALTER DATABASE \"${name}\" RENAME TO \"${name}_before_restore\"' -c 'ALTER DATABASE \"${rest}\" RENAME TO \"${name}\"'" \
    "  ${last}" \
    "Once Seti runs, ${name}_before_restore, the database from before the restore, can go:" \
    "  psql -X -d '${base}/postgres${query}' -c 'DROP DATABASE \"${name}_before_restore\"'"
}

sha256() {
  if have sha256sum; then
    sha256sum
  else
    shasum -a 256
  fi
}

# systemctl --user works here; sets the runtime directory that su and sudo -i sessions lack.
systemd_user() {
  [[ $(uname -s) == Linux ]] && have systemctl || return 1
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-unix:path=${XDG_RUNTIME_DIR}/bus}"
  systemctl --user show-environment >/dev/null 2>&1
}

unit_enabled() { systemd_user && systemctl --user is-enabled "$1" >/dev/null 2>&1; }

# Waits for the health check: ping, then the local token is required and accepted.
health_check() {
  local port unit=
  port="$(setting SETI_PORT)"
  ! unit_enabled seti.service || unit=seti.service
  SETI_URL="http://127.0.0.1:${port:-3006}" \
    SETI_TOKEN_FILE="$(credentials_dir)/local-token-user" \
    SETI_UNIT="$unit" \
    "${SETI_ROOT}/deploy/health-check.sh" "${1:-120}"
}

# Has the running Seti start an idle agent's sandbox with its runtime, as a turn would; $1 says why.
launch_canary() {
  local port
  port="$(setting SETI_PORT)"
  (cd "$SETI_ROOT" && SETI_HOME="$SETI_HOME_DIR" SETI_PORT="${port:-3006}" \
    SETI_TOKEN_FILE="$(credentials_dir)/local-token-user" pnpm --silent --dir server run canary "$1")
}

credentials_dir() {
  local dir
  dir="$(setting SETI_CREDENTIALS_DIR)"
  printf '%s' "${dir:-${SETI_HOME_DIR}/credentials}"
}

UNIT_DIR="${XDG_CONFIG_HOME:-${HOME}/.config}/systemd/user"
UNIT_MARK='# Written by scripts/install.sh from deploy/; run it again to update.'

unit_ours() { [[ -f "${UNIT_DIR}/$1" ]] && grep -qxF "$UNIT_MARK" "${UNIT_DIR}/$1"; }

# Writes a unit from the template deploy/<name>, filling in this install's paths, unless the file there is one the user wrote themselves.
render_unit() {
  local name=$1 dest="${UNIT_DIR}/$1" tmp path_line uv file
  if [[ -f $dest ]] && ! unit_ours "$name"; then
    warn "kept ${dest}: the installer did not write it, so it stays as it is" \
      "move it away and run the installer again to get the installer's unit"
    return 1
  fi
  path_line="$(dirname "$(command -v node)"):${HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin"
  uv="$(command -v uv || printf '%s' "${HOME}/.local/bin/uv")"
  mkdir -p "$UNIT_DIR"
  tmp="$(mktemp)"
  {
    printf '%s\n' "$UNIT_MARK"
    sed -e "s#@SETI_ROOT@#${SETI_ROOT}#g" \
      -e "s#%h/\\.seti#${SETI_HOME_DIR}#g" \
      -e "s#%h/\\.local/bin/uv#${uv}#g" \
      -e "/^EnvironmentFile=/a Environment=PATH=${path_line}" \
      -e "/^EnvironmentFile=/a Environment=SETI_HOME=${SETI_HOME_DIR}" \
      "${SETI_ROOT}/deploy/${name}"
  } >"$tmp"
  install -m 0644 "$tmp" "$dest"
  rm -f "$tmp"
  # systemd refuses to start a unit whose LoadCredential= file is missing; empty means unset.
  sed -n 's/^LoadCredential=[^:]*://p' "$dest" | while IFS= read -r file; do
    [[ -e $file ]] || (umask 077 && : >"$file")
  done
  ok "wrote ${dest}"
}
