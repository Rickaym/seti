import type { EgressWrite, Task } from '@seti/shared'
import { branchRisk, defaultBranches, protectedBranches, pullOfNode, tagReleased } from './egress-github-facts.js'
import type { HeldWrite } from './egress-grants.js'
import { writeKinds } from './egress-kinds.js'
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
 * Whether a push, or a branch moved through the API, updates the repository's default branch or
 * a protected one, which merges a pull request by another route.
 */
async function toBase(write: EgressWrite, repo: string | null): Promise<boolean> {
  const branches = write.refs.filter((ref) => !ref.startsWith('tag ') && !ref.startsWith('delete '))
  if (repo === null || branches.length === 0) {
    return false
  }
  const bases = [...(await defaultBranches(repo)), ...(await protectedBranches(repo))]
  return branches.some((branch) => bases.includes(branch))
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
  const repo = pull?.repo ?? write.repo
  const owner = repo?.split('/')[0]?.toLowerCase()
  const outside = owner !== undefined && !(await ownOwners(task)).has(owner)
  const danger = await dangerOf(write, repo)
  const kinds = writeKinds({ ...write, danger }, await toBase(write, repo))
  const held = { kinds, repo, pr: pull?.number ?? null }
  return { why: whyOf(danger !== null, kinds.includes('merge'), outside), held, pull, danger }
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
