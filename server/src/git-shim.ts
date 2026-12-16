import path from 'node:path'
import { SETI_HOME } from './config.js'
import { SANDBOX_RUN } from './sandbox-mounts.js'
import { writeScript } from './tool-shell.js'

/**
 * Forges whose servers answer a partial clone and later fetch any missing object, under protocol
 * v0 as well as v2. A server that advertises filters under v0 without letting a client fetch any
 * object fails the checkout of a blobless clone, so no other host gets the filter.
 */
const BLOBLESS_HOSTS = ['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org']

/** What an agent learns of its clones. */
export const BLOBLESS_LINE =
  'git clone from GitHub, GitLab, Bitbucket or Codeberg leaves out old file versions, and git fetches each one ' +
  'when a command needs it; only if you truly need all of them locally, run git fetch --refetch --no-filter origin.'

/**
 * A `git` that runs first on every agent's PATH. A clone from a forge that serves partial clones
 * gets `--filter=blob:none` unless it already chose its own history (depth, filter, bare, mirror,
 * reference, shared or local); anything it does not recognise, and every other command, reaches
 * the real git unchanged by exec. It skips its own folder and every shim folder named in
 * SETI_GIT_SHIMS while it looks for the real git, so two copies on PATH never call each other.
 */
const GIT_SHIM = `${[
  '#!/bin/sh',
  '# Seti git shim: a clone from a known forge leaves out old file versions; the rest passes as is.',
  'case $0 in */*) own=${0%/*} ;; *) own=. ;; esac',
  'skip=":${SETI_GIT_SHIMS:-}:$own:"',
  'real=',
  'set -f',
  'saved=$IFS',
  'IFS=:',
  'for dir in $PATH; do',
  '  case $skip in *":${dir:-.}:"*) continue ;; esac',
  '  if [ -f "${dir:-.}/git" ] && [ -x "${dir:-.}/git" ] && ! [ "${dir:-.}/git" -ef "$0" ]; then',
  '    real=${dir:-.}/git',
  '    break',
  '  fi',
  'done',
  'IFS=$saved',
  'set +f',
  'if [ -z "$real" ]; then',
  '  echo "git: no git on PATH besides the Seti shim" >&2',
  '  exit 127',
  'fi',
  'case :${SETI_GIT_SHIMS:-}: in *":$own:"*) ;; *) SETI_GIT_SHIMS=$own${SETI_GIT_SHIMS:+:$SETI_GIT_SHIMS} ;; esac',
  'export SETI_GIT_SHIMS',
  'at=0',
  'cdir=.',
  'want=',
  'found=',
  'for arg do',
  '  at=$((at + 1))',
  '  if [ -n "$want" ]; then',
  '    [ "$want" = C ] && case $arg in /*) cdir=$arg ;; *) cdir=$cdir/$arg ;; esac',
  '    want=',
  '    continue',
  '  fi',
  '  case $arg in',
  '    -C) want=C ;;',
  '    -c | --git-dir | --work-tree | --namespace | --config-env | --super-prefix | --attr-source) want=v ;;',
  '    --git-dir=* | --work-tree=* | --namespace=* | --config-env=* | --super-prefix=* | --attr-source=*) ;;',
  '    --exec-path | --exec-path=* | -p | --paginate | -P | --no-pager | --no-replace-objects | --no-advice) ;;',
  '    --literal-pathspecs | --glob-pathspecs | --noglob-pathspecs | --icase-pathspecs | --no-optional-locks) ;;',
  '    clone)',
  '      found=1',
  '      break',
  '      ;;',
  '    *) exec "$real" "$@" ;;',
  '  esac',
  'done',
  '[ -n "$found" ] || exec "$real" "$@"',
  'clone=$at',
  'repo=',
  'seen=0',
  'ends=0',
  'for arg do',
  '  seen=$((seen + 1))',
  '  [ "$seen" -le "$clone" ] && continue',
  '  if [ -n "$want" ]; then',
  '    want=',
  '    continue',
  '  fi',
  '  if [ "$ends" = 1 ]; then',
  '    [ -z "$repo" ] && repo=$arg',
  '    continue',
  '  fi',
  '  case $arg in',
  '    --) ends=1 ;;',
  '    --depth* | --shallow-since* | --shallow-exclude* | --filter* | --no-filter) exec "$real" "$@" ;;',
  '    --bare | --mirror | --reference* | --shared | -s | --local | -l) exec "$real" "$@" ;;',
  '    -o | -b | -u | -c | -j) want=v ;;',
  '    --origin | --branch | --upload-pack | --template | --separate-git-dir | --config | --jobs) want=v ;;',
  '    --server-option | --bundle-uri | --ref-format | --revision) want=v ;;',
  '    -o?* | -b?* | -u?* | -c?* | -j?* | -q | -v | -n) ;;',
  '    --origin=* | --branch=* | --upload-pack=* | --template=* | --separate-git-dir=* | --config=*) ;;',
  '    --jobs=* | --server-option=* | --bundle-uri=* | --ref-format=* | --revision=*) ;;',
  '    --quiet | --verbose | --progress | --no-progress | --no-checkout | --checkout | --no-hardlinks) ;;',
  '    --hardlinks | --dissociate | --single-branch | --no-single-branch | --tags | --no-tags | --sparse) ;;',
  '    --recurse-submodules | --recurse-submodules=* | --no-recurse-submodules | --no-local) ;;',
  '    --shallow-submodules | --no-shallow-submodules | --remote-submodules | --no-remote-submodules) ;;',
  '    --also-filter-submodules | --reject-shallow | --no-reject-shallow) ;;',
  '    -*) exec "$real" "$@" ;;',
  '    *) [ -z "$repo" ] && repo=$arg ;;',
  '  esac',
  'done',
  'case $repo in',
  '  https://* | http://* | ssh://* | git+ssh://* | ssh+git://*)',
  '    host=${repo#*://}',
  '    host=${host%%/*}',
  '    ;;',
  '  *:*)',
  '    host=${repo%%:*}',
  '    case $host in */*) exec "$real" "$@" ;; esac',
  '    [ -e "$cdir/$repo" ] && exec "$real" "$@"',
  '    ;;',
  '  *) exec "$real" "$@" ;;',
  'esac',
  'host=${host##*@}',
  'host=${host%%:*}',
  'case $host in',
  `  ${BLOBLESS_HOSTS.join(' | ')}) ;;`,
  '  *) exec "$real" "$@" ;;',
  'esac',
  'seen=0',
  'for arg do',
  '  shift',
  '  set -- "$@" "$arg"',
  '  seen=$((seen + 1))',
  '  [ "$seen" = "$clone" ] && set -- "$@" --filter=blob:none',
  'done',
  'exec "$real" "$@"',
].join('\n')}\n`

/** Where a sandbox sees the folder that holds the shim, in its read-only run directory. */
export const SANDBOX_SHIMS = `${SANDBOX_RUN}/shims`

/** Writes the shim into `dir` unless it is current; returns `dir`. */
export function writeGitShim(dir: string): string {
  writeScript(path.join(dir, 'git'), GIT_SHIM)
  return dir
}

/** The shim folder for agents on the host, rewritten whenever it is stale. */
export const hostShims = (): string => writeGitShim(path.join(SETI_HOME, 'bin', 'shims'))

/**
 * `dir` first on a search path, and nowhere else on it. Empty and relative entries go, since the
 * shell reads them as the current folder, where an agent's own program would run.
 */
export function shimmedPath(dir: string, searchPath: string | undefined): string {
  const rest = (searchPath ?? '').split(':').filter((entry) => entry !== dir && path.isAbsolute(entry))
  return searchPath === undefined || searchPath === '' ? dir : [dir, ...rest].join(':')
}
