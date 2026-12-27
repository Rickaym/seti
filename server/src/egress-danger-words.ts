import type { EgressWrite, RequestPlain } from '@seti/shared'

type Danger = NonNullable<EgressWrite['danger']>

const removes = (method: string) => method === 'DELETE'

const named = (danger: Danger, noun: string) => (danger.target === null ? `a ${noun}` : `${noun} ${danger.target}`)

/** "the secret NPM_TOKEN", or "a secret" where the request does not name it. */
const the = (danger: Danger, noun: string) => (danger.target === null ? `a ${noun}` : `the ${noun} ${danger.target}`)

const after = (text: string | null, joiner: string) => (text === null ? '' : `${joiner}${text}`)

type Say = (danger: Danger, repo: string, method: string) => string

const SAY: Readonly<Record<Danger['kind'], Say>> = {
  repo_delete: (_d, repo) => `Delete the repository ${repo}`,
  branch_delete: (d, repo) => `Delete ${named(d, 'branch')} on ${repo}${after(d.detail, ', ')}`,
  tag_delete: (d, repo) => `Delete ${named(d, 'tag')} on ${repo}, ${d.detail ?? 'which a release uses'}`,
  protection: (d, repo) => `Change branch protection${after(d.target, ' of ')} on ${repo}`,
  visibility: (d, repo) => (d.detail === null ? `Change the visibility of ${repo}` : `Make ${repo} ${d.detail}`),
  access: (d, repo, method) =>
    removes(method) ? `Take ${d.target ?? 'access'} off ${repo}` : `Give ${d.target ?? 'someone'} access to ${repo}`,
  release_publish: (d, repo) => `Publish ${named({ ...d, target: d.detail }, 'release')} on ${repo}`,
  release_delete: (_d, repo) => `Delete a release on ${repo}`,
  package_delete: (d) => `Delete ${named(d, 'package')}`,
  secret: (d, repo, method) => `${removes(method) ? 'Delete' : 'Set'} ${the(d, 'secret')} on ${repo}`,
  variable: (d, repo, method) => `${removes(method) ? 'Delete' : 'Set'} ${the(d, 'Actions variable')} on ${repo}`,
  deploy_key: (_d, repo, method) =>
    removes(method) ? `Remove a deploy key from ${repo}` : `Add a deploy key to ${repo}`,
  webhook: (_d, repo, method) =>
    removes(method) ? `Remove a webhook from ${repo}` : `Add or change a webhook on ${repo}`,
}

/** A destructive change in plain words: "Make acme/web public", "Delete branch main on acme/web". */
export function dangerHeadline(danger: Danger, repo: string | null, method: string): string {
  return SAY[danger.kind](danger, repo ?? 'a repository on GitHub', method)
}

/** The request's words for destructive changes: never answerable from a notification. */
export function dangerPlain(headlines: readonly string[], from: string): RequestPlain {
  return {
    actions: headlines.map((text) => ({ text, title: null, quoted: false })),
    note: from,
    warn: true,
    quick: false,
    message: null,
    sends: false,
    edit: null,
    email: null,
    others: 0,
    steps: null,
    accounted: false,
  }
}
