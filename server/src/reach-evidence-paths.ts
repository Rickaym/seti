import path from 'node:path'
import type { LoginKind, MovingKind } from '@seti/shared'

/** One thing a tool call used that the scan counts: a kind and its name, never a value. */
export interface Finding {
  kind: MovingKind
  name: string
  /** A folder the call writes in. */
  write: boolean
}

/** Where a path lands for the scan: the home, Seti's data, hidden paths and the agent's folders. */
export interface PathPlaces {
  home: string
  /** Seti's own data, other agents' roots and the runtime's home, which every sandbox hides. */
  seti: readonly string[]
  /** Paths every sandbox masks beyond the home's logins, such as the policy's own. */
  hidden: readonly string[]
  /** The agent's own folders, which it reads and writes in the sandbox too. */
  own: readonly string[]
  /** Folders it was given read only. */
  readOnly: readonly string[]
}

/** Logins in the home, by the path that holds them, longest first where one holds another. */
const HOME_LOGINS: readonly (readonly [string, LoginKind])[] = [
  ['.ssh', 'ssh_keys'],
  ['.aws', 'aws'],
  ['.config/gh', 'gh'],
  ['.config/gcloud', 'gcloud'],
  ['.azure', 'az'],
  ['.kube', 'kubectl'],
  ['.docker', 'registry'],
  ['.npmrc', 'registry'],
  ['.pypirc', 'registry'],
  ['.cargo/credentials', 'registry'],
  ['.cargo/credentials.toml', 'registry'],
  ['.terraform.d', 'registry'],
  ['.local/share/com.vercel.cli', 'registry'],
  ['.netrc', 'secrets'],
  ['.git-credentials', 'secrets'],
  ['.gnupg', 'secrets'],
  ['.password-store', 'secrets'],
  ['.vault-token', 'secrets'],
  ['.local/share/keyrings', 'secrets'],
  ['.mcp-auth', 'secrets'],
  ['.cloudflared', 'secrets'],
  ['.claude.json', 'secrets'],
]

/** System folders every sandbox shows read only or as its own, so a call there changes nothing. */
const SYSTEM = ['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/etc', '/opt', '/proc', '/sys', '/dev']
const SCRATCH = ['/tmp', '/var', '/run', '/nix', '/snap']

/** Folder depth a finding keeps: two folders under the home, three elsewhere. */
const HOME_DEPTH = 2
const ROOT_DEPTH = 3

const GLOB = /[*?[{]/
/** A path whose last part reads as a file name, by its extension. */
export function looksLikeFile(given: string): boolean {
  const base = path.basename(given)
  return !base.startsWith('.') && /^\.[A-Za-z0-9]{1,8}$/.test(path.extname(base))
}

const inside = (target: string, dir: string): boolean =>
  target === dir || target.startsWith(dir === '/' ? '/' : `${dir}/`)

const insideAny = (target: string, dirs: readonly string[]) => dirs.some((dir) => inside(target, dir))

/** The absolute path a call names, without a glob tail; null for a relative or computed one. */
function absolute(given: string, home: string): string | null {
  if (given === '' || /[$`\0\n]/.test(given)) {
    return null
  }
  const expanded = given === '~' || given.startsWith('~/') ? path.join(home, given.slice(1)) : given
  if (!path.isAbsolute(expanded)) {
    return null
  }
  const glob = expanded.search(GLOB)
  const cut = glob < 0 ? expanded : expanded.slice(0, expanded.lastIndexOf('/', glob) + 1)
  return path.normalize(cut).replace(/(.)\/$/, '$1')
}

function homeLogin(target: string, home: string): LoginKind | null {
  if (!inside(target, home) || target === home) {
    return null
  }
  const rel = target.slice(home.length + 1)
  if (rel.startsWith('.config/') && rel.endsWith('.env')) {
    return 'secrets'
  }
  return HOME_LOGINS.find(([held]) => inside(rel, held))?.[1] ?? null
}

/** A dotfile or dot folder of the home, which the sandbox's private home holds its own of. */
const homeDotfile = (target: string, home: string) =>
  target !== home && inside(target, home) && target.slice(home.length + 1).startsWith('.')

/** The folder a finding names: above any hidden folder, a file's parent, at most a few deep. */
function folderOf(target: string, home: string, file: boolean): string {
  const base = inside(target, home) ? home : '/'
  const parts = (base === '/' ? target.slice(1) : target.slice(home.length + 1)).split('/').filter(Boolean)
  const hidden = parts.findIndex((part) => part.startsWith('.'))
  const visible = hidden < 0 ? parts : parts.slice(0, hidden)
  const named = file && hidden < 0 ? visible.slice(0, -1) : visible
  const kept = named.slice(0, base === home ? HOME_DEPTH : ROOT_DEPTH)
  return kept.length === 0 ? base : path.join(base, ...kept)
}

/**
 * What a path a call reads or writes changes in the sandbox: a login of the user's, Seti's own
 * data, or a folder outside the agent's own; null where the sandbox serves it as it is.
 * `file` marks a path that names a file, such as a file tool's.
 */
export function pathFinding(given: string, places: PathPlaces, use: { write: boolean; file: boolean }): Finding | null {
  const target = absolute(given, places.home)
  if (target === null || insideAny(target, places.own) || (!use.write && insideAny(target, places.readOnly))) {
    return null
  }
  const login = homeLogin(target, places.home)
  if (login !== null) {
    return { kind: 'login', name: login, write: false }
  }
  if (insideAny(target, SYSTEM) || insideAny(target, SCRATCH)) {
    return null
  }
  if (insideAny(target, places.seti)) {
    return { kind: 'seti', name: 'seti', write: false }
  }
  if (insideAny(target, places.hidden)) {
    return { kind: 'login', name: 'secrets', write: false }
  }
  if (homeDotfile(target, places.home)) {
    return null
  }
  const folder = folderOf(target, places.home, use.file)
  return folder === '/' ? null : { kind: 'folder', name: folder, write: use.write }
}
