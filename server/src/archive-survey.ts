import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { REBUILDABLE_DIRS, REBUILDABLE_IF_IGNORED, type ArchivedFolder } from '@seti/shared'
import { ended, feedStdin, programPath, recordsOf } from './archive-process.js'
import { rebuildableKind, type Candidate } from './folder-scans.js'
import { isRepoRoot } from './git-dirs.js'
import { unsavedWork } from './git-state.js'
import { within } from './path-within.js'
import { judgeCandidates } from './rebuildable.js'
import { SECRETS } from './workspace/dir.js'

/** A folder an archive packs: its kind and where it lies. */
export interface Source {
  kind: ArchivedFolder['kind']
  dir: string
}

/**
 * What a bundle must hold and what it leaves out, by member name: the path from the folder that
 * holds the source, one character per byte so any file name survives.
 */
export interface Survey {
  kept: Set<string>
  leftOut: string[]
}

const NAMED = [...REBUILDABLE_DIRS, ...REBUILDABLE_IF_IGNORED].flatMap((name) => ['-o', '-name', name]).slice(1)
/** Prints every entry but sockets, which tar skips; a folder with a rebuildable name ends in `/`. */
const ENTRIES = ['-type', 's', '-o', '-type', 'd', '(', ...NAMED, ')', '-printf', String.raw`%p/\0`, '-prune']
const OTHERS = ['-o', '-printf', String.raw`%p\0`]
const REPOSITORIES = ['-name', '.git', '-prune', '-printf', String.raw`%h\0`]

/** A name git or tar would not read back as it is written, so the folder stays in the bundle. */
const UNSAFE_NAME = /[\n\uFFFD]|(?:^|\/)[\s:]/

const textOf = (name: string) => Buffer.from(name, 'latin1').toString('utf8')
const bytesOf = (text: string) => Buffer.from(text, 'utf8').toString('latin1')

/** Runs find once in each of `starts`, given relative to `cwd`, and yields what it prints. */
async function* findIn(cwd: string, starts: readonly string[], expression: readonly string[]): AsyncGenerator<string> {
  if (starts.length === 0) {
    return
  }
  const args = ['-0', '-I{}', programPath('find'), '{}', ...expression]
  const child = spawn(programPath('xargs'), args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
  const done = Promise.all([
    ended(child, 'find'),
    feedStdin(child.stdin, [Readable.from([Buffer.from(starts.join('\0'), 'latin1')])]),
  ])
  done.catch(() => undefined)
  yield* recordsOf(child.stdout, '\0')
  await done
}

/** Tells whether a folder lies in a repository's own data, where a branch may have any name. */
function gitDataCheck(base: string): (dir: string) => boolean {
  const known = new Map<string, boolean>([[base, false]])
  const inGitData = (dir: string): boolean => {
    const found =
      known.get(dir) ??
      (path.basename(dir) === '.git' ||
        ['HEAD', 'objects', 'refs'].every((name) => fs.existsSync(path.join(dir, name))) ||
        inGitData(path.dirname(dir)))
    known.set(dir, found)
    return found
  }
  return (dir) => inGitData(path.dirname(dir))
}

/** Of the ignored build outputs `dirs`, those that hold a repository with work found nowhere else. */
async function withUnsavedRepos(base: string, dirs: readonly string[]): Promise<Set<string>> {
  const starts = dirs.map((dir) => bytesOf(path.relative(base, dir)))
  const unsaved = new Set<string>()
  for await (const name of findIn(base, starts, REPOSITORIES)) {
    const repo = path.join(base, textOf(name))
    const owner = dirs.find((dir) => within(repo, dir))
    if (owner === undefined || unsaved.has(owner)) {
      continue
    }
    if (!isRepoRoot(repo) || (await unsavedWork(repo, async () => Promise.resolve(false))) !== null) {
      unsaved.add(owner)
    }
  }
  return unsaved
}

/**
 * Which of the folders `names` in `source` a reinstall or a build makes again, as Storage judges
 * them. Build output also stays when only a folder above it is ignored, which says nothing of it.
 */
async function rebuildableOf(source: string, names: readonly string[]): Promise<Set<string>> {
  const base = path.dirname(source)
  const inGitData = gitDataCheck(base)
  const candidates = names.flatMap((name): Candidate[] => {
    const dir = path.join(base, textOf(name))
    const kind = UNSAFE_NAME.test(textOf(name)) || inGitData(dir) ? null : rebuildableKind(dir)
    return kind === null ? [] : [{ dir, kind }]
  })
  const outputs = candidates.filter(({ kind }) => kind === 'ignored').map(({ dir }) => dir)
  const parents = [...new Set(outputs.map((dir) => path.dirname(dir)))].filter((dir) => !isRepoRoot(dir))
  const asked = [...candidates, ...parents.map((dir): Candidate => ({ dir, kind: 'ignored' }))]
  const targets = new Set((await judgeCandidates(source, asked)).targets)
  const ignored = outputs.filter((dir) => targets.has(dir) && !targets.has(path.dirname(dir)))
  const unsaved = await withUnsavedRepos(base, ignored)
  const always = candidates.filter(({ dir, kind }) => kind === 'always' && targets.has(dir)).map(({ dir }) => dir)
  return new Set(
    [...always, ...ignored.filter((dir) => !unsaved.has(dir))].map((dir) => bytesOf(path.relative(base, dir))),
  )
}

async function surveyInto(survey: Survey, source: Source): Promise<void> {
  const base = path.dirname(source.dir)
  const top = path.basename(source.dir)
  const secrets = source.kind === 'workspace' ? [`${top}/${SECRETS}`] : []
  const skipped = secrets.flatMap((name) => ['-path', name, '-prune', '-o'])
  survey.leftOut.push(...secrets)
  let starts = [top]
  while (starts.length > 0) {
    const named: string[] = []
    for (const start of starts) {
      survey.kept.add(start)
    }
    for await (const name of findIn(base, starts, ['-mindepth', '1', ...skipped, ...ENTRIES, ...OTHERS])) {
      if (name.endsWith('/')) {
        named.push(name.slice(0, -1))
      } else {
        survey.kept.add(name)
      }
    }
    const rebuildable = await rebuildableOf(source.dir, named)
    for (const name of rebuildable) {
      survey.leftOut.push(name)
    }
    starts = named.filter((name) => !rebuildable.has(name))
  }
}

/** Reads what the bundle of `sources` must hold: all but what a rebuild makes again and secrets. */
export async function surveySources(sources: readonly Source[]): Promise<Survey> {
  const survey: Survey = { kept: new Set(), leftOut: [] }
  for (const source of sources) {
    await surveyInto(survey, source)
  }
  return survey
}
