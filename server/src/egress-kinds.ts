import type { EgressWrite, GitHubKind, GitHubOrdinary } from '@seti/shared'
import { mutationDanger } from './egress-danger.js'
import { repoTail } from './egress-repo-path.js'

type Danger = NonNullable<EgressWrite['danger']>

/** REST writes by the path after /repos/<owner>/<repo>, first match winning. */
const REST_KINDS: readonly [RegExp, GitHubOrdinary][] = [
  [/^\/(?:issues|pulls)\/(?:\d+\/)?comments(?:\/\d+(?:\/replies)?)?$/, 'comment'],
  [/^\/(?:issues\/comments|pulls\/comments)\/\d+(?:\/replies)?$/, 'comment'],
  [/^\/pulls\/\d+\/(?:reviews|requested_reviewers)(?:\/.*)?$/, 'review'],
  [/^\/(?:issues\/\d+\/)?(?:labels|assignees)(?:\/.*)?$/, 'label'],
  [/^\/pulls(?:\/\d+(?:\/update-branch)?)?$/, 'pr'],
  [/^\/issues(?:\/\d+(?:\/lock)?)?$/, 'issue'],
  [/^\/actions\/(?:runs|jobs)\/\d+\/(?:rerun|rerun-failed-jobs|cancel|force-cancel)$/, 'rerun'],
  [/^\/actions\/workflows\/[^/]+\/dispatches$|^\/dispatches$/, 'workflow'],
  [/^\/releases(?:\/\d+)?$/, 'release'],
  [/^\/git\/refs(?:\/.*)?$/, 'push'],
  [/^\/contents\/./, 'push'],
]

/** GraphQL mutations by the kind of write they make. */
const MUTATION_KINDS: Readonly<Record<string, GitHubKind>> = {
  addComment: 'comment',
  updateIssueComment: 'comment',
  addPullRequestReviewComment: 'comment',
  addPullRequestReviewThreadReply: 'comment',
  createPullRequest: 'pr',
  updatePullRequest: 'pr',
  closePullRequest: 'pr',
  reopenPullRequest: 'pr',
  markPullRequestReadyForReview: 'pr',
  convertPullRequestToDraft: 'pr',
  updatePullRequestBranch: 'pr',
  addPullRequestReview: 'review',
  submitPullRequestReview: 'review',
  resolveReviewThread: 'review',
  unresolveReviewThread: 'review',
  requestReviews: 'review',
  createIssue: 'issue',
  updateIssue: 'issue',
  closeIssue: 'issue',
  reopenIssue: 'issue',
  addLabelsToLabelable: 'label',
  removeLabelsFromLabelable: 'label',
  addAssigneesToAssignable: 'label',
  removeAssigneesFromAssignable: 'label',
  mergePullRequest: 'merge',
  enablePullRequestAutoMerge: 'merge',
  enqueuePullRequest: 'merge',
  mergeBranch: 'merge',
  updateRef: 'merge',
  updateRefs: 'merge',
  createCommitOnBranch: 'push',
}

function restKind(write: EgressWrite): GitHubKind {
  if (write.host === 'uploads.github.com') {
    return 'release'
  }
  const rest = repoTail(write.path)
  return REST_KINDS.find(([shape]) => rest !== null && shape.test(rest))?.[1] ?? 'write'
}

/** The destructive kinds of a write; a push Seti could not check in full may delete either. */
function destroyed(write: EgressWrite, dangers: readonly Danger[]): GitHubKind[] {
  const unchecked = write.kind === 'push' && dangers.some((danger) => danger.target === null)
  return unchecked ? ['branch_delete', 'tag_delete'] : dangers.map((danger) => danger.kind)
}

/** The kinds a request's route or mutations name; none for GraphQL that Seti could not read. */
function routeKinds(write: EgressWrite): GitHubKind[] {
  if (write.kind === 'push') {
    return ['push']
  }
  return write.path === '/graphql'
    ? write.mutations.map((name) => MUTATION_KINDS[name] ?? mutationDanger(name) ?? 'write')
    : [restKind(write)].filter((kind) => kind !== 'write')
}

/**
 * Every kind of GitHub write a request makes, which `GitHub(...)` rules name: its destructive
 * changes, any merge (an update of the default or a protected branch is one), and the push, REST
 * route or GraphQL mutations themselves; `write` alone for a request none of these name.
 */
export function writeKinds(write: EgressWrite, toBase: boolean, dangers: readonly Danger[]): GitHubKind[] {
  const merges: GitHubKind[] = write.merge !== null || toBase ? ['merge'] : []
  const kinds = new Set([...destroyed(write, dangers), ...merges, ...routeKinds(write)])
  return kinds.size === 0 ? ['write'] : [...kinds]
}
