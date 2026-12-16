import type { EgressWrite, GitHubKind, GitHubOrdinary } from '@seti/shared'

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
}

function restKind(write: EgressWrite): GitHubKind {
  if (write.host === 'uploads.github.com') {
    return 'release'
  }
  const rest = write.repo === null ? null : write.path.slice(`/repos/${write.repo}`.length)
  return REST_KINDS.find(([shape]) => rest !== null && shape.test(rest))?.[1] ?? 'write'
}

/**
 * The kinds of GitHub write a request makes, which `GitHub(...)` rules name: its destructive
 * change, a merge (an update of the default or a protected branch counts as one), a push, the
 * REST route's kind, or each GraphQL mutation's; `write` for anything else.
 */
export function writeKinds(write: EgressWrite, toBase: boolean): GitHubKind[] {
  if (write.danger !== null) {
    return [write.danger.kind]
  }
  if (write.merge !== null || toBase) {
    return ['merge']
  }
  if (write.kind === 'push') {
    return ['push']
  }
  if (write.path === '/graphql') {
    const kinds = write.mutations.map((name) => MUTATION_KINDS[name] ?? 'write')
    return kinds.length === 0 ? ['write'] : [...new Set(kinds)]
  }
  return [restKind(write)]
}
