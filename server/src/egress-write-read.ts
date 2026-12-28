import type { EgressWrite, Task } from '@seti/shared'
import { baseBranch, branchRisk, pullOfNode, repoOfId, tagReleased } from './egress-github-facts.js'
import type { HeldWrite } from './egress-grants.js'
import { UNNAMED_MERGE } from './egress-graphql.js'
import { writeKinds } from './egress-kinds.js'
import { repoIdOf } from './egress-repo-path.js'
import { DEFAULT_REF } from './egress-writes.js'
import { ownOwners } from './outward-push.js'

/** Why the proxy asks about a write: a destructive change, a merge, outside the user, or a write. */
export type Why = 'danger' | 'merge' | 'outside' | 'write'

type Danger = NonNullable<EgressWrite['danger']>

/** A held write as Seti reads it: why it asks, its kinds and repository, and what it merges. */
export interface Read {
  why: Why
  /** Whether its repository is outside the user's organisations, whatever else makes it ask. */
  outside: boolean
  held: HeldWrite
  pull: { repo: string; number: number } | null
  dangers: readonly Danger[]
}

/** Destructive kinds that ask only when the branch or tag matters. */
const DELETES = new Set<Danger['kind']>(['branch_delete', 'tag_delete'])

async function pullOf(write: EgressWrite): Promise<Read['pull']> {
  const merge = write.merge
  if (merge === null) {
    return null
  }
  if (merge.number !== null && write.repo !== null) {
    return { repo: write.repo, number: merge.number }
  }
  return merge.node === null ? null : pullOfNode(merge.node)
}

/**
 * Whether a write updates the repository's default branch or a protected one, as a push, a
 * contents commit, a branch moved through the API or a commit through GraphQL, which merges into
 * it by another route. What GitHub told the proxy with the write's own credential decides; the
 * host's gh reads a branch the proxy said nothing of.
 */
async function toBase(write: EgressWrite, repo: string | null): Promise<boolean> {
  const branches = write.refs.filter((ref) => !ref.startsWith('tag ') && !ref.startsWith('delete '))
  if (repo === null || branches.length === 0) {
    return false
  }
  if (branches.includes(DEFAULT_REF)) {
    return true
  }
  const told = new Map((write.bases ?? []).map(({ branch, base }) => [branch, base]))
  const bases = await Promise.all(branches.map(async (branch) => told.get(branch) ?? baseBranch(repo, branch)))
  return bases.includes(true)
}

/**
 * The write with the name of a repository its path gives by id, read as one by name. One Seti
 * cannot name asks as a merge it cannot tie to a pull request.
 */
export async function byRepoName(write: EgressWrite): Promise<EgressWrite> {
  const id = write.host === 'github.com' ? null : repoIdOf(write.path)
  if (id === null || write.repo !== `repository ${id}`) {
    return write
  }
  const repo = await repoOfId(id)
  return repo === null ? { ...write, merge: UNNAMED_MERGE } : { ...write, repo }
}

/** A deleted branch or tag that asks: a branch at risk, or a tag a release uses; else null. */
async function riskyDelete(repo: string, ref: string): Promise<Danger | null> {
  if (ref.startsWith('tag ')) {
    const tag = ref.slice('tag '.length)
    return (await tagReleased(repo, tag)) ? { kind: 'tag_delete', target: tag, detail: null } : null
  }
  const risk = await branchRisk(repo, ref)
  return risk === null ? null : { kind: 'branch_delete', target: ref, detail: risk }
}

/** The destructive changes a write makes, confirmed where a delete asks only when it matters. */
async function dangersOf(write: EgressWrite, repo: string | null): Promise<Danger[]> {
  const { danger } = write
  if (danger !== null && (repo === null || danger.target === null || !DELETES.has(danger.kind))) {
    return [danger]
  }
  if (repo === null) {
    return []
  }
  const target = danger?.target ?? null
  const named = danger?.kind === 'tag_delete' ? `tag ${target ?? ''}` : target
  const pushed = write.refs.filter((ref) => ref.startsWith('delete ')).map((ref) => ref.slice('delete '.length))
  const risky: Danger[] = []
  for (const ref of [...(named === null ? [] : [named]), ...pushed]) {
    const found = await riskyDelete(repo, ref)
    risky.push(...(found === null ? [] : [found]))
  }
  return risky
}

/** Why Seti asks about a write, its kinds and repository, and what it merges or destroys. */
export async function readWrite(task: Task, write: EgressWrite): Promise<Read> {
  const pull = write.merge === null ? null : await pullOf(write)
  const repo = pull?.repo ?? write.repo
  const owner = repo?.split('/')[0]?.toLowerCase()
  const outside = owner !== undefined && !(await ownOwners(task)).has(owner)
  const dangers = await dangersOf(write, repo)
  const kinds = writeKinds(write, await toBase(write, repo), dangers)
  const held = { kinds, repo, pr: pull?.number ?? null }
  return { why: whyOf(dangers.length > 0, kinds.includes('merge'), outside), outside, held, pull, dangers }
}

function whyOf(destroys: boolean, merges: boolean, outside: boolean): Why {
  if (destroys) {
    return 'danger'
  }
  if (merges) {
    return 'merge'
  }
  return outside ? 'outside' : 'write'
}
