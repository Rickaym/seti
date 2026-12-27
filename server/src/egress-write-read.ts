import type { EgressWrite, Task } from '@seti/shared'
import { mergesOn } from './egress-branch-facts.js'
import {
  baseBranch,
  branchRisk,
  defaultBranchNow,
  hostLookup,
  pullNow,
  pullOfNode,
  pullsInto,
  repoOfId,
  tagReleased,
  type PullNow,
} from './egress-github-facts.js'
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
  held: HeldWrite
  pull: { repo: string; number: number } | null
  danger: Danger | null
  /** The default or protected branches it updates, `HEAD` for the default one. */
  bases: readonly string[]
}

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
 * The branches a write updates that are the repository's default or a protected one, as a push, a
 * contents commit, a branch moved through the API or a commit through GraphQL, which merges into
 * it by another route. What GitHub told the proxy with the write's own credential decides; the
 * host's gh reads a branch the proxy said nothing of.
 */
async function basesOf(write: EgressWrite, repo: string | null): Promise<string[]> {
  const branches = write.refs.filter((ref) => !ref.startsWith('tag ') && !ref.startsWith('delete '))
  if (repo === null) {
    return []
  }
  const told = new Map((write.bases ?? []).map(({ branch, base }) => [branch, base]))
  const isBase = async (branch: string) => branch === DEFAULT_REF || (told.get(branch) ?? baseBranch(repo, branch))
  const bases = await Promise.all(branches.map(async (branch) => ({ branch, base: await isBase(branch) })))
  return bases.filter(({ base }) => base).map(({ branch }) => branch)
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

/** The destructive change a write makes, confirmed where a delete asks only when it matters. */
async function dangerOf(write: EgressWrite, repo: string | null): Promise<Danger | null> {
  const { danger } = write
  if (
    repo !== null &&
    danger !== null &&
    danger.target !== null &&
    (danger.kind === 'branch_delete' || danger.kind === 'tag_delete')
  ) {
    return riskyDelete(repo, danger.kind === 'tag_delete' ? `tag ${danger.target}` : danger.target)
  }
  if (danger !== null || repo === null) {
    return danger
  }
  for (const ref of write.refs.filter((one) => one.startsWith('delete '))) {
    const risky = await riskyDelete(repo, ref.slice('delete '.length))
    if (risky !== null) {
      return risky
    }
  }
  return null
}

/** Why Seti asks about a write, its kinds and repository, and what it merges or destroys. */
export async function readWrite(task: Task, write: EgressWrite): Promise<Read> {
  const pull = write.merge === null ? null : await pullOf(write)
  const edited = write.edits === undefined ? null : await pullOfNode(write.edits)
  const repo = pull?.repo ?? write.repo ?? edited?.repo ?? null
  const owner = repo?.split('/')[0]?.toLowerCase()
  const outside = owner !== undefined && !(await ownOwners(task)).has(owner)
  const danger = await dangerOf(write, repo)
  const bases = await basesOf(write, repo)
  const kinds = writeKinds({ ...write, danger }, bases.length > 0)
  const held = { kinds, repo, pr: pull?.number ?? edited?.number ?? null }
  return { why: whyOf(danger !== null, kinds.includes('merge'), outside), held, pull, danger, bases }
}

/** The most refs of a push the proxy reads; a push with this many may update others it did not. */
const REFS_READ = 50

/**
 * The branch a base one names: `HEAD` is the default, and one GitHub did not vouch for is
 * unknown.
 */
async function namedBase(write: EgressWrite, repo: string | null, branch: string): Promise<string | null> {
  if (branch === DEFAULT_REF) {
    return repo === null ? null : defaultBranchNow(repo)
  }
  return write.bases?.some((one) => one.branch === branch && one.own === true) === true ? branch : null
}

/** What a merge goes into, as GitHub says at this moment; null stands for a branch it did not say. */
export interface MergeTargets {
  branches: (string | null)[]
  /** The pull request as just read, for the record of the merge. */
  pull: PullNow | null
}

/**
 * The branches a write merges into itself, as GitHub says now: the base of the pull request,
 * never what the agent's request says, and each base branch it updates. Auto-merge names none,
 * since its base may change before it merges.
 */
export async function directTargets(write: EgressWrite, { held, pull, bases }: Read): Promise<MergeTargets> {
  const named = await Promise.all(bases.map(async (branch) => namedBase(write, held.repo, branch)))
  const pushed = write.refs.length < REFS_READ ? named : [...named, null]
  if (write.merge === null) {
    return { branches: pushed, pull: null }
  }
  const now = pull === null || write.merge.auto ? null : await pullNow(pull.repo, pull.number)
  return { branches: [now?.base ?? null, ...pushed], pull: now }
}

/**
 * The branches a write merges into, which rules that name one are read against: its own, and one
 * unknown more when any of them is the head of a pull request that merges by itself, or may be.
 */
export async function mergeTargets(write: EgressWrite, read: Read): Promise<MergeTargets> {
  const own = await directTargets(write, read)
  const { repo } = read.held
  const named = [...new Set(own.branches)].filter((branch) => branch !== null)
  if (repo === null || named.length === 0) {
    return own
  }
  const onward = await Promise.all(named.map(async (branch) => mergesOn(hostLookup, repo, branch)))
  return onward.includes(true) ? { ...own, branches: [...own.branches, null] } : own
}

/** The branches a write deletes, which moves or closes the pull requests into them. */
function deletedBranches(write: EgressWrite, danger: Danger | null): string[] {
  const pushed = write.refs.filter((ref) => ref.startsWith('delete ')).map((ref) => ref.slice('delete '.length))
  const named = [write.danger, danger].flatMap((one) => (one?.kind === 'branch_delete' ? [one.target] : []))
  return [...new Set([...pushed, ...named])].flatMap((ref) => (ref === null || ref.startsWith('tag ') ? [] : [ref]))
}

/** Whether a write may change which branch a pull request goes into, one set to auto-merge too. */
export async function movesBase(write: EgressWrite, { held, danger }: Read): Promise<boolean> {
  if (write.retargets === true || write.refs.length >= REFS_READ) {
    return true
  }
  const { repo } = held
  if (write.danger?.kind === 'branch_delete' && write.danger.target === null) {
    return true
  }
  const deleted = deletedBranches(write, danger)
  const into = await Promise.all(deleted.map(async (branch) => repo === null || pullsInto(repo, branch)))
  return into.includes(true)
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
