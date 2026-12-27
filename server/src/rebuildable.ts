import path from 'node:path'
import type { Candidate } from './folder-scans.js'
import { isRepoRoot } from './git-dirs.js'
import { agentGitWithin } from './git.js'
import { within } from './path-within.js'
import { createLimiter } from './pollers/scheduler.js'

const GIT_TIMEOUT_MS = 10_000
const GIT_BATCH = 100
const REPOS_AT_ONCE = 4

/** The repository whose work tree holds `dir`, looking up to `base`; null outside one. */
function repoOf(dir: string, base: string): string | null {
  for (let current = path.dirname(dir); within(current, base); current = path.dirname(current)) {
    if (isRepoRoot(current)) {
      return current
    }
    if (current === base) {
      break
    }
  }
  return null
}

const chunks = <T>(items: readonly T[]) =>
  Array.from({ length: Math.ceil(items.length / GIT_BATCH) }, (_, i) => items.slice(i * GIT_BATCH, (i + 1) * GIT_BATCH))

/** The folders, relative to the repository, that hold at least one file git tracks. */
async function trackedIn(repo: string, rels: readonly string[]): Promise<Set<string>> {
  const tracked = new Set<string>()
  for (const chunk of chunks(rels)) {
    const listed = await agentGitWithin(GIT_TIMEOUT_MS, repo, 'ls-files', '-z', '--', ...chunk)
    for (const file of listed.split('\0').filter((name) => name !== '')) {
      const owner = chunk.find((rel) => within(file, rel))
      if (owner !== undefined) {
        tracked.add(owner)
      }
    }
  }
  return tracked
}

const exitCode = (e: unknown) => (e instanceof Error && 'code' in e ? e.code : undefined)

/** The folders, relative to the repository, that git ignores; check-ignore exits 1 for none. */
async function ignoredIn(repo: string, rels: readonly string[]): Promise<Set<string>> {
  const ignored = new Set<string>()
  for (const chunk of chunks(rels)) {
    const listed = await agentGitWithin(GIT_TIMEOUT_MS, repo, 'check-ignore', '--', ...chunk).catch((e: unknown) => {
      if (exitCode(e) === 1) {
        return ''
      }
      throw e
    })
    for (const line of listed.split('\n').filter((name) => name !== '')) {
      ignored.add(line)
    }
  }
  return ignored
}

export interface Judged {
  targets: string[]
  kept: { dir: string; reason: string }[]
}

/** One repository's candidates: never a folder git tracks files in, build output only if ignored. */
async function judgeInRepo(repo: string, found: readonly Candidate[], judged: Judged): Promise<void> {
  const rels = found.map((candidate) => path.relative(repo, candidate.dir))
  try {
    const tracked = await trackedIn(repo, rels)
    const ignored = await ignoredIn(
      repo,
      rels.filter((_, i) => found[i]?.kind === 'ignored'),
    )
    found.forEach((candidate, i) => {
      const rel = rels[i] ?? ''
      if (tracked.has(rel)) {
        judged.kept.push({ dir: candidate.dir, reason: 'git tracks files in it' })
      } else if (candidate.kind === 'ignored' && !ignored.has(rel)) {
        judged.kept.push({ dir: candidate.dir, reason: 'git does not ignore it, so it may be source' })
      } else {
        judged.targets.push(candidate.dir)
      }
    })
  } catch {
    judged.kept.push(...found.map((candidate) => ({ dir: candidate.dir, reason: 'git could not check it' })))
  }
}

/** Which candidates Clean removes, and why it leaves the others. */
export async function judgeCandidates(base: string, candidates: readonly Candidate[]): Promise<Judged> {
  const judged: Judged = { targets: [], kept: [] }
  const byRepo = new Map<string, Candidate[]>()
  for (const candidate of candidates) {
    const repo = repoOf(candidate.dir, base)
    if (repo !== null) {
      byRepo.set(repo, [...(byRepo.get(repo) ?? []), candidate])
    } else if (candidate.kind === 'always') {
      judged.targets.push(candidate.dir)
    } else {
      judged.kept.push({ dir: candidate.dir, reason: 'it is in no git repository, so it may be source' })
    }
  }
  const limit = createLimiter(REPOS_AT_ONCE)
  await Promise.all([...byRepo].map(async ([repo, found]) => limit(async () => judgeInRepo(repo, found, judged))))
  return judged
}
