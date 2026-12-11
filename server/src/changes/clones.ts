import fs from 'node:fs'
import path from 'node:path'
import type { ChangeClone } from '@seti/shared'
import { gitDirs } from '../git-dirs.js'
import { agentGitSeen } from '../git.js'
import { HttpError } from '../http.js'
import { agentGitView } from '../outward-folder.js'
import { isHidden, openRoots, pathProblem, type FileContext, type OpenRoot } from '../task-files.js'

const GIT_TIMEOUT_MS = 10_000
/** Repositories one agent's changes list offers at most. */
const CLONES_MAX = 20
/** Roots that hold the agent's code; the workspace and the sandbox roots never hold a clone. */
const CODE_ROOTS = new Set(['cwd', 'repo', 'dir'])

/** Runs one git command in a clone, as the agent's git sees it, and returns its output. */
export type CloneGit = (...args: string[]) => Promise<string>

/** A repository the agent works in, with the Files root it lies in. */
export interface Clone extends ChangeClone {
  root: OpenRoot
  /** The clone's folder inside its root, or '' when the root is the clone. */
  sub: string
  git: CloneGit
}

type Found = Omit<Clone, 'git'>

/** The repositories right in one root: the root itself when it is one, else its child folders. */
async function inRoot(root: OpenRoot, place: (dir: string) => string, files: FileContext): Promise<Found[]> {
  if (gitDirs(root.path, place) !== null) {
    return [{ id: root.id, label: root.label, path: root.path, root, sub: '' }]
  }
  const entries = await fs.promises.readdir(root.real, { withFileTypes: true })
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .filter((name) => {
      const real = path.join(root.real, name)
      return !isHidden(real, files.rules) && pathProblem(real, files.rules) === null
    })
    .filter((name) => gitDirs(path.join(root.path, name), place) !== null)
    .toSorted((a, b) => a.localeCompare(b, 'en'))
    .map((name) => ({ id: `${root.id}:${name}`, label: name, path: path.join(root.path, name), root, sub: name }))
}

/**
 * The repositories the agent works in: each of its folders that is one, and the clones right
 * inside a folder that is not, such as the ones an agent clones into its own working folder.
 */
export async function agentClones(files: FileContext): Promise<Clone[]> {
  const view = await agentGitView(files.task)
  const seen = new Set<string>()
  const roots = openRoots(files).filter((root) => CODE_ROOTS.has(root.kind))
  const found = (await Promise.all(roots.map(async (root) => inRoot(root, view.folder, files).catch(() => []))))
    .flat()
    .filter((clone) => {
      const key = path.join(clone.root.real, clone.sub)
      const fresh = !seen.has(key)
      seen.add(key)
      return fresh
    })
    .slice(0, CLONES_MAX)
  return found.map((clone) => {
    const at = { dir: clone.path, place: view.folder }
    return { ...clone, git: async (...args: string[]) => agentGitSeen(GIT_TIMEOUT_MS, at, [], ...args) }
  })
}

/** The clone an id names, the first one without an id; null when the agent works in none. */
export function pickClone(clones: readonly Clone[], id: string | undefined): Clone | null {
  if (id === undefined) {
    return clones[0] ?? null
  }
  const clone = clones.find((each) => each.id === id)
  if (clone === undefined) {
    throw new HttpError(404, `No repository ${id} for this agent`)
  }
  return clone
}

/** The checked-out branch, the branches to compare against and the default base among them. */
export interface CloneRefs {
  branch: string | null
  /** Short names, the default first. */
  bases: string[]
  /** Each short name's full ref, which git is given so no name reads as an option. */
  full: Map<string, string>
}

const PREFERRED = ['origin/main', 'origin/master', 'main', 'master']
const BASES_MAX = 100

const shortName = (ref: string) => ref.replace(/^refs\/(heads|remotes)\//, '')

/** Reads the clone's branches: `origin/HEAD` names the default, else main or master, else HEAD's. */
export async function cloneRefs(git: CloneGit): Promise<CloneRefs> {
  const out = await git('for-each-ref', '--format=%(HEAD)%09%(refname)%09%(symref)', 'refs/heads', 'refs/remotes')
  const full = new Map<string, string>()
  let branch: string | null = null
  let remoteDefault: string | null = null
  for (const line of out.split('\n')) {
    const [head = '', ref = '', symref = ''] = line.split('\t')
    if (ref === '') {
      continue
    }
    if (symref !== '') {
      remoteDefault = ref === 'refs/remotes/origin/HEAD' ? shortName(symref) : remoteDefault
      continue
    }
    full.set(shortName(ref), ref)
    branch = head === '*' ? shortName(ref) : branch
  }
  const names = [...full.keys()]
  const first =
    [remoteDefault, ...PREFERRED].find((name) => name !== null && full.has(name)) ?? branch ?? names[0] ?? null
  const rest = names.filter((name) => name !== first).toSorted((a, b) => a.localeCompare(b, 'en'))
  const bases = (first === null ? rest : [first, ...rest]).slice(0, BASES_MAX)
  return { branch, bases, full }
}

/** git's tree with no files, to compare against in a repository without a commit. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

/** The base asked for, or the default; refused when the clone has no such branch. */
export function pickBase(refs: CloneRefs, asked: string | undefined, label: string): string | null {
  if (asked === undefined) {
    return refs.bases[0] ?? null
  }
  if (!refs.bases.includes(asked)) {
    throw new HttpError(400, `${label} has no branch ${asked} to compare against`)
  }
  return asked
}

/**
 * The commit the working copy is compared against: where HEAD left the base, the base itself
 * when they share no history, HEAD without a base, and the empty tree before the first commit.
 */
export async function compareFrom(git: CloneGit, refs: CloneRefs, base: string | null): Promise<string> {
  const head = await git('rev-parse', '--verify', '--quiet', 'HEAD^{commit}').catch(() => '')
  const ref = base === null ? undefined : refs.full.get(base)
  if (ref === undefined) {
    return head === '' ? EMPTY_TREE : head
  }
  if (head === '') {
    return git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`)
  }
  return git('merge-base', ref, head).catch(async () => git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`))
}
