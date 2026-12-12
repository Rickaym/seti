import fs from 'node:fs'
import os from 'node:os'
import { pushRuleOwner, type GitHubKind, type Task } from '@seti/shared'
import { agentGitReading, agentGitSeen } from './git.js'
import { gh, viewerLogin } from './github.js'
import { agentGitView, type AgentGitView } from './outward-folder.js'
import { cliWrites } from './policy/cli-writes.js'
import { outwardCalls, type Outward, type OutwardAction } from './policy/outward.js'
import { rewriteUrl } from './push-url.js'
import { cache } from './redis.js'
import { permissionRules } from './store/permissions.js'

const GIT_TIMEOUT_MS = 5000

/** A push, fork or other write the user is asked about first, as the request reads on a phone. */
export interface OutsidePush {
  action: OutwardAction
  /** `owner/repo`, an owner, or null where Seti could not tell. */
  target: string | null
  /** The owner an allow rule `PushTo(owner)` would let through, or null. */
  owner: string | null
  /** Why Seti could not tell, where the reason line says it. */
  why?: string
}

const VERBS: Record<OutwardAction, string> = {
  push: 'Push to',
  fork: 'Fork',
  pr: 'Open a pull request on',
  api: 'Write to',
  'pr comment': 'Comment on',
  'pr review': 'Review',
  'pr merge': 'Merge into',
  'pr close': 'Close a pull request on',
  'pr reopen': 'Reopen a pull request on',
  'pr ready': 'Mark a pull request ready on',
  'pr edit': 'Edit a pull request on',
  'pr lock': 'Lock a pull request on',
  'pr unlock': 'Unlock a pull request on',
  'pr update-branch': 'Update a pull request on',
  'pr revert': 'Revert a pull request on',
  'issue create': 'Open an issue on',
  'issue comment': 'Comment on',
  'issue close': 'Close an issue on',
  'issue reopen': 'Reopen an issue on',
  'issue edit': 'Edit an issue on',
  'issue delete': 'Delete an issue on',
  'issue lock': 'Lock an issue on',
  'issue unlock': 'Unlock an issue on',
  'issue pin': 'Pin an issue on',
  'issue unpin': 'Unpin an issue on',
  'issue transfer': 'Move an issue on',
  'issue develop': 'Link a branch on',
  'release create': 'Publish a release on',
  'release edit': 'Edit a release on',
  'release delete': 'Delete a release on',
  'release upload': 'Upload to a release on',
  'release delete-asset': 'Delete a release asset on',
}

/** The request's line: "Push to acme/tool, outside your organisations", or why Seti asks. */
export function outsideText(push: OutsidePush): string {
  if (push.target !== null) {
    return `${VERBS[push.action]} ${push.target}, outside your organisations`
  }
  const unknown = `${VERBS[push.action]} a repository Seti cannot tell is yours`
  return push.why === undefined ? unknown : `${unknown}, ${push.why}`
}

/** The organisations of the signed-in gh account, read once an hour; none when gh cannot say. */
async function organisations(): Promise<string[]> {
  try {
    const listed = await cache.remember('gh:orgs', 60 * 60, async () =>
      gh(['api', 'user/orgs', '--paginate', '--jq', '.[].login']),
    )
    return listed.split('\n').filter((line) => line.trim() !== '')
  } catch {
    return []
  }
}

/** Owners the agent pushes to without asking: the gh login, its organisations, the agent's repos. */
export async function ownOwners(task: Task): Promise<Set<string>> {
  const login = await viewerLogin().catch(() => null)
  const repos = task.repos.map((repo) => repo.slug.split('/')[0] ?? '')
  const all = [...(login === null ? [] : [login]), ...(await organisations()), ...repos]
  return new Set(all.filter((owner) => owner !== '').map((owner) => owner.toLowerCase()))
}

const SCP_URL = /^(?:[\w.-]+@)?([\w.-]+):(?!\/)(.+)$/

/** `host/owner/repo` of a remote URL or `owner/repo`, or null for a local path. */
export function repoOf(given: string): { host: string; owner: string; repo: string } | null {
  const text = given
    .trim()
    .replace(/\.git$/, '')
    .replace(/\/$/, '')
  if (/^(\/|\.|~|file:)/.test(text)) {
    return null
  }
  const scp = SCP_URL.exec(text)
  let host = 'github.com'
  let rest = text
  if (/^[a-z+]+:\/\//.test(text)) {
    const url = new URL(text)
    host = url.hostname
    rest = url.pathname.replace(/^\//, '')
  } else if (scp !== null) {
    host = scp[1] ?? ''
    rest = scp[2] ?? ''
  }
  const [owner = '', repo = ''] = rest.split('/')
  return owner === '' ? null : { host: host.toLowerCase(), owner, repo }
}

/** Git in the agent's folder as its own git sees it: hostile config read, nothing run. */
type Git = (...args: string[]) => Promise<string>

/** A key as git reads it: from the repository first, else from the agent's global config. */
async function setting(git: Git, repoOnly: Git, key: string): Promise<string> {
  const own = await repoOnly('config', '--get', key).catch(() => '')
  return own === '' ? git('config', '--get', key).catch(() => '') : own
}

/** The remote git pushes to by default from the folder's branch, as git itself picks it. */
async function defaultRemote(git: Git, repoOnly: Git): Promise<string> {
  const branch = await repoOnly('symbolic-ref', '--short', '-q', 'HEAD').catch(() => '')
  const keys = [
    ...(branch === '' ? [] : [`branch.${branch}.pushRemote`]),
    'remote.pushDefault',
    ...(branch === '' ? [] : [`branch.${branch}.remote`]),
  ]
  for (const key of keys) {
    const name = await setting(git, repoOnly, key)
    if (name !== '') {
      return name
    }
  }
  return 'origin'
}

/** Whether a push from the folder also pushes its submodules, to remotes Seti does not read. */
async function pushesSubmodules(git: Git, repoOnly: Git): Promise<boolean> {
  const push = (await setting(git, repoOnly, 'push.recurseSubmodules')).toLowerCase()
  const recurse = (await setting(git, repoOnly, 'submodule.recurse')).toLowerCase()
  return push === 'on-demand' || (push === '' && ['true', 'yes', 'on', '1'].includes(recurse))
}

/** The URLs a remote of the folder names, rewrites applied; '*' takes every remote's. */
async function remoteUrls(git: Git, repoOnly: Git, remote: string | null): Promise<string[]> {
  const names = remote === '*' ? (await git('remote')).split('\n') : [remote ?? (await defaultRemote(git, repoOnly))]
  const urls = await Promise.all(
    names
      .filter((name) => name.trim() !== '')
      .flatMap((name) => [
        git('remote', 'get-url', '--push', '--all', '--', name),
        ...(remote === '*' ? [git('remote', 'get-url', '--all', '--', name)] : []),
      ]),
  )
  return [...new Set(urls.flatMap((out) => out.split('\n')).filter((line) => line.trim() !== ''))]
}

/** A place a call reaches: a URL or `owner/repo`, null where unknown, or a folder not made yet. */
type Reached = string | null | { missing: string }

const NOT_YET = { missing: 'from a folder that does not exist yet' }

/** Whether git failed because the folder is in no repository, where gh cannot pick one either. */
const noRepository = (error: unknown) =>
  error instanceof Error && 'stderr' in error && /not a git repository/i.test(String(error.stderr))

/**
 * The places a push from a folder reaches, or [null] where git cannot say or it reaches more. A
 * gh call in a folder outside any repository reaches none, since gh fails there without writing.
 */
async function pushedFrom(
  view: AgentGitView,
  dir: string,
  where: { remote?: string | null; url?: string },
): Promise<Reached[]> {
  if (!fs.existsSync(view.folder(dir))) {
    return [NOT_YET]
  }
  const at = { dir, place: view.folder }
  const git: Git = async (...args) => agentGitSeen(GIT_TIMEOUT_MS, at, view.globals, ...args)
  const repoOnly: Git = async (...args) => agentGitSeen(GIT_TIMEOUT_MS, at, [], ...args)
  try {
    if (await pushesSubmodules(git, repoOnly)) {
      return [null]
    }
    const urls =
      where.url === undefined
        ? await remoteUrls(git, repoOnly, where.remote ?? null)
        : [rewriteUrl(where.url, await git('config', '--get-regexp', '^url\\.').catch(() => ''))]
    return urls.length === 0 ? [null] : urls
  } catch (error) {
    return where.remote === '*' && noRepository(error) ? [] : [null]
  }
}

/**
 * The one repository a push from the folder to a remote (git's default when null) reaches:
 * `owner/repo` on GitHub, `host/owner/repo` elsewhere; null where the push check reads not one.
 */
export async function pushTarget(task: Task, dir: string, remote: string | null): Promise<string | null> {
  const [only, ...more] = await pushedFrom(await agentGitView(task), dir, { remote })
  const repo = typeof only === 'string' && more.length === 0 ? repoOf(only) : null
  if (repo === null || repo.repo === '') {
    return null
  }
  const name = `${repo.owner}/${repo.repo}`
  return repo.host === 'github.com' ? name : `${repo.host}/${name}`
}

/** Agent settings that shape a new clone's remotes, or name more remotes than its origin. */
const SHAPES_CLONES =
  /^(remote\.|includeif\.|branch\..*\.(pushremote|remote)$|init\.templatedir$|clone\.defaultremotename$|push\.recursesubmodules$|submodule\.recurse$)/i

/**
 * Where a push from a clone the line makes goes: its URL after the agent's global rewrites, read
 * from the agent's global config alone (scope `command`), never from a repository around /tmp.
 */
async function freshFrom(view: AgentGitView, url: string): Promise<Reached[]> {
  const git: Git = async (...args) => agentGitReading(GIT_TIMEOUT_MS, os.tmpdir(), view.globals, ...args)
  const agentOwn = async (...args: string[]) =>
    (await git('config', '--show-scope', ...args))
      .split('\n')
      .filter((line) => line.startsWith('command\t'))
      .map((line) => line.slice('command\t'.length))
  try {
    if ((await agentOwn('--list', '--name-only')).some((name) => SHAPES_CLONES.test(name.trim()))) {
      return [null]
    }
    const rewrites = await agentOwn('--get-regexp', '^url\\.').catch(() => [])
    return [rewriteUrl(url, rewrites.join('\n'))]
  } catch {
    return [null]
  }
}

/** The repositories a call reaches: each with its owner, a bare owner, or null where unknown. */
async function reached(call: Outward, view: AgentGitView): Promise<Reached[]> {
  const { where } = call
  if ('unknown' in where) {
    return [null]
  }
  if ('owner' in where) {
    return [`${where.owner}/`]
  }
  if ('fresh' in where) {
    return freshFrom(view, where.fresh)
  }
  return 'repo' in where ? [where.repo] : pushedFrom(view, where.dir, where)
}

/** Owners the user's own `PushTo(owner)` allow rules name, global and the agent's, with their ids. */
export async function allowedOwners(taskId: string): Promise<Map<string, number[]>> {
  const rules = [...(await permissionRules.list(null)), ...(await permissionRules.list(taskId))]
  const owners = new Map<string, number[]>()
  for (const rule of rules) {
    const named = rule.behavior === 'allow' ? pushRuleOwner(rule.rule)?.toLowerCase() : undefined
    if (named !== undefined) {
      owners.set(named, [...(owners.get(named) ?? []), rule.id])
    }
  }
  return owners
}

/** One reached repository the user is asked about, or null for one of their own. */
function outside(action: OutwardAction, given: Reached, own: Set<string>): OutsidePush | null {
  if (typeof given === 'object' && given !== null) {
    return { action, target: null, owner: null, why: given.missing }
  }
  const repo = given === null ? undefined : repoOf(given)
  if (repo === null) {
    return null
  }
  if (repo === undefined) {
    return { action, target: null, owner: null }
  }
  const onGithub = repo.host === 'github.com'
  if (onGithub && own.has(repo.owner.toLowerCase())) {
    return null
  }
  const name = repo.repo === '' ? repo.owner : `${repo.owner}/${repo.repo}`
  return { action, target: onGithub ? name : `${repo.host}/${name}`, owner: onGithub ? repo.owner : null }
}

/**
 * The pushes, forks, pull requests and other writes of a shell line that reach a repository
 * outside the user's own organisations, or that Seti cannot place; the user's `PushTo` rules
 * let a GitHub owner through. Read on the host with git's hostile-repository guards, never in
 * the sandbox.
 */
export async function outsidePushes(task: Task, command: string, cwd: string | null): Promise<OutsidePush[]> {
  const calls = outwardCalls(command, cwd, os.homedir())
  if (calls.length === 0) {
    return []
  }
  const [own, allowed, view] = await Promise.all([ownOwners(task), allowedOwners(task.id), agentGitView(task)])
  const found = await Promise.all(
    calls.map(async (call) => (await reached(call, view)).map((given) => outside(call.action, given, own))),
  )
  return found
    .flat()
    .filter((push): push is OutsidePush => push !== null)
    .filter((push) => push.owner === null || !allowed.has(push.owner.toLowerCase()))
}

/** A write a shell line names, as the proxy's grant reads it: `owner/repo`, or null for any. */
export interface NamedWrite {
  kind: GitHubKind | '*'
  repo: string | null
  /** The pull request a merge names, where the line names exactly one. */
  pr?: number
}

/** The one pull request a line's `gh pr merge` names, by number or URL; undefined otherwise. */
function mergedPr(command: string): number | undefined {
  const found = [...command.matchAll(/\bgh\s+pr\s+merge\s+(?:-{1,2}[\w-]+\s+)*(?:#?(\d+)|\S*\/pull\/(\d+))\b/g)]
  const numbers = new Set(found.map((match) => Number(match[1] ?? match[2])))
  const [only] = numbers
  return numbers.size === 1 ? only : undefined
}

/** The grants a write names: a merge also covers deleting the PR's own branch, a push. */
function grantsOf(action: OutwardAction, repo: string | null, pr: number | undefined): NamedWrite[] {
  const kind = grantKind(action)
  if (kind !== 'merge') {
    return [{ kind, repo }]
  }
  return [
    { kind, repo, ...(pr === undefined ? {} : { pr }) },
    { kind: 'push', repo },
  ]
}

/** The GitHub kinds of the push check's writes; an API write through `gh api` covers every one. */
const ACTION_KINDS: Readonly<Record<string, GitHubKind | '*'>> = {
  push: 'push',
  fork: 'write',
  pr: 'pr',
  api: '*',
  'pr comment': 'comment',
  'issue comment': 'comment',
  'pr review': 'review',
  'pr merge': 'merge',
}

/** The grant kind of a write the push check reads, by its action and the CLI group it is in. */
function grantKind(action: OutwardAction): NamedWrite['kind'] {
  const named = ACTION_KINDS[action]
  if (named !== undefined) {
    return named
  }
  if (action.startsWith('issue ')) {
    return 'issue'
  }
  return action.startsWith('release ') ? 'release' : 'pr'
}

/** The GitHub repository a reached place names; null for any, undefined for none on GitHub. */
function githubRepo(given: Reached): string | null | undefined {
  if (typeof given !== 'string') {
    return null
  }
  const repo = repoOf(given)
  if (repo?.host !== 'github.com') {
    return undefined
  }
  return repo.repo === '' ? null : `${repo.owner}/${repo.repo}`.toLowerCase()
}

/**
 * Every GitHub push and write a shell line names, inside the user's organisations or not, read as
 * the push check reads them; a place it cannot read counts as any repository.
 */
export async function namedWrites(task: Task, command: string, cwd: string | null): Promise<NamedWrite[]> {
  const calls = outwardCalls(command, cwd, os.homedir())
  const cli = cliWrites(command)
  if (calls.length === 0) {
    return cli
  }
  const view = await agentGitView(task)
  const found = await Promise.all(
    calls.map(async (call) =>
      (await reached(call, view)).flatMap((given) => {
        const repo = githubRepo(given)
        return repo === undefined ? [] : grantsOf(call.action, repo, mergedPr(command))
      }),
    ),
  )
  return [...found.flat(), ...cli]
}
