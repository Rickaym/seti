import path from 'node:path'
import type { Outward } from './outward-where.js'

/** What makes a folder the line enters later: a clone of a URL, or a worktree of a repository. */
type Made = { cloned: string } | { worktreeOf: string } | { unknown: string }

/** Folders a line makes, each with the `&&` list it was made in. */
export type MadeFolders = Map<string, { chain: number; made: Made }>

const CLONE_FLAGS = new Set([
  '-q',
  '--quiet',
  '-v',
  '--verbose',
  '--progress',
  '-n',
  '--no-checkout',
  '--single-branch',
  '--no-single-branch',
  '--no-tags',
  '--recurse-submodules',
  '--shallow-submodules',
  '--no-shallow-submodules',
  '--sparse',
  '--dissociate',
  '--also-filter-submodules',
  '--reject-shallow',
  '--no-reject-shallow',
  '-l',
  '--local',
  '--no-hardlinks',
  '-s',
  '--shared',
])
const CLONE_PAIRED = ['-b', '--branch', '--depth', '--shallow-since', '--shallow-exclude', '--reference', '--filter']
const WORKTREE_FLAGS = new Set([
  '-f',
  '--force',
  '--detach',
  '--checkout',
  '--no-checkout',
  '--lock',
  '-q',
  '--quiet',
  '--track',
  '--no-track',
  '--guess-remote',
  '--no-guess-remote',
  '--orphan',
])
const WORKTREE_PAIRED = ['-b', '-B', '--reason']
/** Options with a value that change a new clone's remotes or config, which Seti does not read. */
const UNREAD_PAIRED = ['-c', '--config', '-o', '--origin', '-u', '--upload-pack', '--template', '--separate-git-dir']

/** The words that are no options, and whether an option may change the remotes it makes. */
function operands(args: readonly string[], flags: ReadonlySet<string>, paired: readonly string[]) {
  const found: string[] = []
  let unread = false
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at] ?? ''
    if (word === '--') {
      return { found: [...found, ...args.slice(at + 1)], unread }
    }
    const name = word.split('=')[0] ?? ''
    if (!word.startsWith('-')) {
      found.push(word)
    } else if (paired.includes(word) || UNREAD_PAIRED.includes(word)) {
      unread ||= UNREAD_PAIRED.includes(word)
      at += 1
    } else if (!flags.has(word) && !(word.includes('=') && paired.includes(name))) {
      unread = true
    }
  }
  return { found, unread }
}

/** The folder `git clone <url>` makes without one named: the URL's last part without `.git`. */
function cloneName(url: string): string {
  const last =
    url
      .split(/[/:]/)
      .filter((part) => part !== '')
      .pop() ?? ''
  return last.endsWith('.git') ? last.slice(0, -'.git'.length) : last
}

const resolved = (dir: string, given: string | undefined) =>
  given === undefined || given === '' || /[$`~*?]/.test(given) ? null : path.resolve(dir, given)

/**
 * The folder a `git clone` or `git worktree add` makes, from the words after git's own options,
 * run in `dir`; `settings` is why git's own options leave its remotes unread, if they do.
 */
export function madeFolder(
  words: readonly string[],
  dir: string | null,
  settings: string | undefined,
): { folder: string; made: Made } | null {
  const [command, sub] = words
  const isClone = command === 'clone'
  if (dir === null || !(isClone || (command === 'worktree' && sub === 'add'))) {
    return null
  }
  const args = words.slice(isClone ? 1 : 2)
  const named = isClone ? operands(args, CLONE_FLAGS, CLONE_PAIRED) : operands(args, WORKTREE_FLAGS, WORKTREE_PAIRED)
  const [first, second] = named.found
  const folder = isClone ? resolved(dir, second ?? cloneName(first ?? '')) : resolved(dir, first)
  if (folder === null) {
    return null
  }
  if (named.unread || settings !== undefined || first === undefined) {
    return { folder, made: { unknown: 'the same command makes the folder in a way Seti does not read' } }
  }
  return { folder, made: isClone ? { cloned: first } : { worktreeOf: dir } }
}

const within = (child: string, parent: string) => child === parent || child.startsWith(parent + path.sep)

/** Where a clone the line made sends what is pushed from it, by the remote or URL the call names. */
function fromClone(call: Outward, cloned: string): Outward {
  const { where } = call
  if ('url' in where) {
    return { action: call.action, where: { fresh: where.url } }
  }
  const remote = 'remote' in where ? where.remote : null
  return remote === null || remote === '*' || remote === 'origin'
    ? { action: call.action, where: { fresh: cloned } }
    : { action: call.action, where: { unknown: 'the new clone has no such remote' } }
}

/**
 * A call from a folder the same `&&` list made before it, read where git reads it: a worktree in
 * its repository (every remote where git picks one), a clone by the URL it was made from.
 */
export function inMade(call: Outward, folders: MadeFolders, chain: number): Outward {
  const { where } = call
  if (!('dir' in where)) {
    return call
  }
  const entry = [...folders.entries()]
    .filter(([folder, one]) => one.chain === chain && within(where.dir, folder))
    .sort(([a], [b]) => b.length - a.length)[0]
  const made = entry?.[1].made
  if (made === undefined) {
    return call
  }
  if ('unknown' in made) {
    return { action: call.action, where: made }
  }
  if ('cloned' in made) {
    return fromClone(call, made.cloned)
  }
  const remote = 'remote' in where ? (where.remote ?? '*') : undefined
  return remote === undefined
    ? { action: call.action, where: { ...where, dir: made.worktreeOf } }
    : { action: call.action, where: { remote, dir: made.worktreeOf } }
}
