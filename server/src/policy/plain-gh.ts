import type { OutwardAction } from './outward-where.js'
import { isOn, parseOptions, textOf, type OptionSpec, type Parsed } from './plain-options.js'

/** Where a write acts: a GitHub repository the command names, or the one of the folder it runs in. */
type PlainRepo = { slug: string } | { dir: string }

/** A write Seti names in plain words, before it reads the folder's repository and branch. */
export interface PlainWrite {
  /** The write as the push check names it. */
  action: OutwardAction
  repo: PlainRepo
  /** The pull request it acts on; null for a push, a new PR or a release. */
  number: number | null
  /** The agent's own words the summary quotes, such as a new PR's title; null with none. */
  quoted: string | null
  /** For a push: the remote by name (null for git's default) and the branches it names. */
  push?: { remote: string | null; src: string | null; dst: string | null }
  /** Whether a notification offers only Open, as for a forced push or an admin merge. */
  careful: boolean
  /** Whether it merges a PR, which a notification answers only while its checks pass. */
  merges?: boolean
  /** Whether a merge waits on its checks as auto-merge, taking what is pushed until then. */
  auto?: boolean
  /** The agent's own words the write sends in full, such as a merge commit's subject and body. */
  message?: string
  /** The sentence, from the repository's name and, for a push, the branch. */
  say: (names: { repo: string; branch: string }) => string
}

const REPO: OptionSpec = { repo: ['value', 'R'] }
/** Text the command gives as written; a file it would read and post is not read here. */
const BODY: OptionSpec = { body: ['value', 'b'] }

const MERGE: OptionSpec = {
  ...REPO,
  ...BODY,
  squash: ['switch', 's'],
  rebase: ['switch', 'r'],
  merge: ['switch', 'm'],
  'delete-branch': ['switch', 'd'],
  auto: ['switch'],
  admin: ['switch'],
  subject: ['value', 't'],
  'match-head-commit': ['value'],
  'author-email': ['value', 'A'],
}
const CLOSE: OptionSpec = { ...REPO, comment: ['value', 'c'], 'delete-branch': ['switch', 'd'] }
const READY: OptionSpec = { ...REPO, undo: ['switch'] }
const REVIEW: OptionSpec = {
  ...REPO,
  ...BODY,
  approve: ['switch', 'a'],
  'request-changes': ['switch', 'r'],
  comment: ['switch', 'c'],
}
const COMMENT: OptionSpec = { ...REPO, ...BODY }
const CREATE: OptionSpec = {
  ...REPO,
  ...BODY,
  title: ['value', 't'],
  base: ['value', 'B'],
  head: ['value', 'H'],
  draft: ['switch', 'd'],
  fill: ['switch', 'f'],
  'fill-first': ['switch'],
  'fill-verbose': ['switch'],
  label: ['value', 'l'],
  reviewer: ['value', 'r'],
  assignee: ['value', 'a'],
  milestone: ['value', 'm'],
  project: ['value', 'p'],
  template: ['value', 'T'],
  'no-maintainer-edit': ['switch'],
}
const RELEASE: OptionSpec = {
  ...REPO,
  title: ['value', 't'],
  notes: ['value', 'n'],
  'generate-notes': ['switch'],
  draft: ['switch', 'd'],
  prerelease: ['switch', 'p'],
  latest: ['switch'],
  target: ['value'],
}

const NAME = /^[\w.-]+$/
const NUMBER = /^\d{1,9}$/
const PR_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d{1,9})$/

/** A GitHub repository as `-R` takes it: `owner/repo`, `github.com/owner/repo` or its URL. */
function slugOf(given: string): string | null {
  const parts = given
    .replace(/^https:\/\//, '')
    .replace(/(\.git)?\/?$/, '')
    .split('/')
  const [owner = '', repo = ''] = parts.length === 3 && parts[0] === 'github.com' ? parts.slice(1) : parts
  const named = (parts.length === 2 || parts[0] === 'github.com') && NAME.test(owner) && NAME.test(repo)
  return named && parts.length <= 3 ? `${owner}/${repo}` : null
}

/** The repository `-R` names, the folder's without it; null where `-R` names none Seti reads. */
function repoOf(parsed: Parsed, dir: string | null): PlainRepo | null {
  const given = textOf(parsed, 'repo')
  if (given === undefined) {
    return dir === null ? null : { dir }
  }
  const slug = slugOf(given)
  return slug === null ? null : { slug }
}

/** The one PR a command names, by number or URL; a URL must agree with any `-R`. */
function prOf(parsed: Parsed, dir: string | null): { repo: PlainRepo; number: number } | null {
  const [word, ...more] = parsed.positionals
  const repo = repoOf(parsed, dir)
  if (word === undefined || more.length > 0 || repo === null) {
    return null
  }
  if (NUMBER.test(word)) {
    return { repo, number: Number(word) }
  }
  const url = PR_URL.exec(word)
  const slug = url === null ? '' : `${url[1] ?? ''}/${url[2] ?? ''}`
  const agrees = 'dir' in repo || repo.slug.toLowerCase() === slug.toLowerCase()
  return url !== null && agrees ? { repo: { slug }, number: Number(url[3]) } : null
}

/** The one switch among `names` that is on, '' with none, or null with more than one. */
function oneOf(parsed: Parsed, names: readonly string[]): string | null {
  const on = names.filter((name) => isOn(parsed, name))
  return on.length > 1 ? null : (on[0] ?? '')
}

const METHODS: Readonly<Record<string, string>> = {
  squash: ' by squash',
  rebase: ' by rebase',
  merge: ' by merge commit',
}

type Recogniser = (args: readonly string[], dir: string | null) => PlainWrite | null

/** A write on one PR: its options read, its sentence from the PR's `repo#number`. */
function onPr(
  action: OutwardAction,
  spec: OptionSpec,
  sentence: (parsed: Parsed, ref: string) => string | null,
  extra: (parsed: Parsed) => Partial<PlainWrite> = () => ({}),
): Recogniser {
  return (args, dir) => {
    const parsed = parseOptions(args, spec)
    const pr = parsed === null ? null : prOf(parsed, dir)
    if (parsed === null || pr === null || sentence(parsed, '') === null) {
      return null
    }
    const say = ({ repo }: { repo: string }) => sentence(parsed, `${repo}#${String(pr.number)}`) ?? ''
    return { action, ...pr, quoted: null, careful: false, ...extra(parsed), say }
  }
}

/** A merge commit's subject and body as the command gives them, for the request's message. */
function commitMessage(parsed: Parsed): { message?: string } {
  const words = [textOf(parsed, 'subject'), textOf(parsed, 'body')].filter((part) => part !== undefined && part !== '')
  return words.length === 0 ? {} : { message: words.join('\n\n') }
}

const deletes = (parsed: Parsed) => (isOn(parsed, 'delete-branch') ? ', and delete its branch' : '')

function mergeSentence(parsed: Parsed, ref: string): string | null {
  const method = oneOf(parsed, ['squash', 'rebase', 'merge'])
  if (method === null) {
    return null
  }
  const auto = isOn(parsed, 'auto') ? ', once its checks pass, with any commits pushed to it until then' : ''
  const admin = isOn(parsed, 'admin') ? ', as admin past branch rules' : ''
  return `Merge ${ref}${METHODS[method] ?? ''}${deletes(parsed)}${auto}${admin}`
}

const REVIEWS: Readonly<Record<string, string>> = {
  approve: 'Approve',
  'request-changes': 'Request changes on',
  comment: 'Leave a review comment on',
}

function reviewSentence(parsed: Parsed, ref: string): string | null {
  const kind = oneOf(parsed, Object.keys(REVIEWS))
  return kind === null || kind === '' ? null : `${REVIEWS[kind] ?? ''} ${ref}`
}

/** A new PR in `-R` or the folder's repository, quoting the title the command gives. */
const createPr: Recogniser = (args, dir) => {
  const parsed = parseOptions(args, CREATE)
  const repo = parsed === null ? null : repoOf(parsed, dir)
  if (parsed === null || repo === null || parsed.positionals.length > 0) {
    return null
  }
  const base = textOf(parsed, 'base')
  const draft = isOn(parsed, 'draft') ? ' as a draft' : ''
  const into = base === undefined ? '' : ` into ${base}`
  const say = (names: { repo: string }) => `Open a PR in ${names.repo}${into}${draft}`
  return { action: 'pr', repo, number: null, quoted: textOf(parsed, 'title') ?? null, careful: false, say }
}

/** A release of one tag with no files attached. */
const createRelease: Recogniser = (args, dir) => {
  const parsed = parseOptions(args, RELEASE)
  const repo = parsed === null ? null : repoOf(parsed, dir)
  const [tag, ...files] = parsed?.positionals ?? []
  if (parsed === null || repo === null || tag === undefined || files.length > 0 || !NAME.test(tag)) {
    return null
  }
  const draft = isOn(parsed, 'draft') ? ' as a draft' : ''
  const pre = isOn(parsed, 'prerelease') ? ', marked pre-release' : ''
  const say = (names: { repo: string }) => `Publish release ${tag} in ${names.repo}${draft}${pre}`
  return { action: 'release create', repo, number: null, quoted: textOf(parsed, 'title') ?? null, careful: false, say }
}

/** The gh writes Seti names, by `group verb`. */
export const ghRecognisers: Readonly<Record<string, Recogniser>> = {
  'pr merge': onPr('pr merge', MERGE, mergeSentence, (parsed) => ({
    merges: true,
    auto: isOn(parsed, 'auto'),
    careful: isOn(parsed, 'admin'),
    ...commitMessage(parsed),
  })),
  'pr close': onPr('pr close', CLOSE, (parsed, ref) => {
    const comment = textOf(parsed, 'comment') === undefined ? '' : ', with a comment'
    return `Close ${ref}${deletes(parsed)}${comment}`
  }),
  'pr ready': onPr('pr ready', READY, (parsed, ref) =>
    isOn(parsed, 'undo') ? `Turn ${ref} back into a draft` : `Mark ${ref} ready for review`,
  ),
  'pr review': onPr('pr review', REVIEW, reviewSentence),
  'pr comment': onPr('pr comment', COMMENT, (_parsed, ref) => `Comment on ${ref}`),
  'pr create': createPr,
  'release create': createRelease,
}
