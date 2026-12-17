import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { extraDirs, isolationOf, type MemoryCap, type Task } from '@seti/shared'
import { agentPaths } from './agent-paths.js'
import { CLAUDE_HOME, CREDENTIALS, DATABASE_URL, REDIS_URL, SETI_HOME, SETI_SOURCE_DIR } from './config.js'
import type { Section } from './context-budget.js'
import { hostShims, shimmedPath } from './git-shim.js'
import { projectSettingsRules, userSettingsRules } from './inherited-rules.js'
import { mergeHoldOn } from './merge-hold.js'
import { memoryEnv } from './node-heap.js'
import { hostPassedEnv } from './passed-env.js'
import type { GuardScope } from './permission-guard.js'
import { builtInRules, composeRules, type PermissionSettings } from './permission-policy.js'
import type { RuleSources } from './policy/sources.js'
import { releaseInstallBase } from './release-install.js'
import type { SandboxDirs } from './sandbox-own-dirs.js'
import { secretDenyRules, setiHomePaths, unsandboxedHookRules, type SandboxContext } from './sandbox.js'
import { permissionRules } from './store/permissions.js'
import { sandboxPolicy } from './store/sandbox.js'
import { hostToolShell, toolShellEnv } from './tool-shell.js'

/**
 * Returns extra system prompt text for a task, or null when it has nothing to add.
 * @public
 */
export type ContextProvider = (taskId: string) => string | null | Promise<string | null>

/**
 * How a provider's text shrinks on a small model window: in `trim` order, lowest first, to the
 * `lean` provider's text, or dropped without one. A provider without it always stays.
 */
interface Trim {
  trim: number
  lean?: ContextProvider
}

const contextProviders: { provider: ContextProvider; trim: Trim | null }[] = []

/** @public */
export function registerContextProvider(provider: ContextProvider, trim: Trim | null = null): void {
  contextProviders.push({ provider, trim })
}

/** Every provider's section for the task, in the order they were registered. */
export async function contextSections(taskId: string): Promise<Section[]> {
  return Promise.all(
    contextProviders.map(async ({ provider, trim }) => ({
      text: await provider(taskId),
      lean: trim?.lean === undefined ? null : await trim.lean(taskId),
      trim: trim?.trim ?? null,
    })),
  )
}

/** An unsandboxed process tree's environment: none of Seti's settings, its cap, Seti's git first. */
export function agentEnv(cap: MemoryCap | null): Record<string, string> {
  const env = hostPassedEnv(process.env)
  return { ...env, PATH: shimmedPath(hostShims(), env.PATH), ...hostLimitsEnv(cap) }
}

/** The heap size and tool prefix of a process tree on the host, under the cap that holds it. */
export const hostLimitsEnv = (cap: MemoryCap | null): Record<string, string> => ({
  ...memoryEnv(process.env.NODE_OPTIONS, cap),
  ...(cap === null ? {} : toolShellEnv(hostToolShell())),
})

/** The folders besides cwd the agent works in: its repos and dirs, then its Seti workspace. */
export const workingDirs = (task: Task) =>
  [...new Set([...extraDirs(task), agentPaths(task).files])].filter((dir) => dir !== task.cwd)

/** The database and cache socket directories, which no sandbox mounts. */
function socketDirs(): string[] {
  const database = new URL(DATABASE_URL).searchParams.get('host')
  const dirs = [database ?? '', REDIS_URL.startsWith('/') ? path.dirname(REDIS_URL) : '']
  return dirs.filter((dir) => dir.startsWith('/') && fs.existsSync(dir)).map((dir) => fs.realpathSync(dir))
}

/** The per-user credentials root systemd fills, and the server's own directory when elsewhere. */
function credentialDirs(): string[] {
  const runtime = process.env.XDG_RUNTIME_DIR ?? `/run/user/${String(os.userInfo().uid)}`
  const root = path.join(runtime, 'credentials')
  const own = CREDENTIALS.dev ? null : CREDENTIALS.dir
  return own === null || own.startsWith(`${root}/`) ? [root] : [root, own]
}

export function sandboxContext(): SandboxContext {
  return {
    home: os.homedir(),
    setiHome: SETI_HOME,
    claudeHome: CLAUDE_HOME,
    sockets: socketDirs(),
    credentials: credentialDirs(),
    installBase: releaseInstallBase(SETI_SOURCE_DIR),
  }
}

/** Names the task in its process's environment, so the resource sampler can tell processes apart. */
export const TASK_ID_ENV = 'SETI_TASK_ID'

const GUARDED_HOME = ['.ssh', '.aws', '.config']

/** Edits under the home folders that hold credentials and settings, for every agent. */
const guardedEdits = (home: string) =>
  GUARDED_HOME.flatMap((dir) => [`Edit(/${path.join(home, dir)})`, `Edit(/${path.join(home, dir)}/**)`])

/** Seti's own rules for the task's agent, by source, without Claude Code's settings files. */
async function setiRules(task: Task): Promise<Omit<RuleSources, 'inherited'>> {
  const policy = await sandboxPolicy.get()
  const sandboxed = policy.enabled && task.sandbox
  const ctx = sandboxContext()
  const secrets = [...secretDenyRules(policy, ctx), ...guardedEdits(ctx.home)]
  return {
    builtIn: builtInRules(),
    sandboxed,
    hostNetwork: isolationOf(task, policy.enabled) === 'open',
    mergeHold: mergeHoldOn(task.id, isolationOf(task, policy.enabled) === 'closed'),
    workspace: `Edit(/${agentPaths(task).files}/**)`,
    stored: [...(await permissionRules.list(null)), ...(await permissionRules.list(task.id))],
    fixedDeny: sandboxed ? [...secrets, ...unsandboxedHookRules()] : secrets,
    cwd: task.cwd,
  }
}

/** Whether the built-in merge rule covers the agent now: closed sandbox, its hold started. */
export async function mergeSkipped(task: Task): Promise<boolean> {
  const policy = await sandboxPolicy.get()
  return mergeHoldOn(task.id, isolationOf(task, policy.enabled) === 'closed')
}

/** Every rule the task's agent runs with, by source, Claude Code's settings files included. */
export async function ruleSources(task: Task, held: ReadonlySet<string> = new Set()): Promise<RuleSources> {
  const inherited = [
    ...userSettingsRules().map((rule) => ({ ...rule, anchor: CLAUDE_HOME })),
    ...projectSettingsRules(task.cwd, held).map((rule) => ({
      ...rule,
      anchor: task.cwd,
    })),
  ]
  return { ...(await setiRules(task)), inherited }
}

/**
 * The allow, ask and deny rules the task's agent runs with: built-in, edits in its workspace,
 * global and its own, with the deny rules that keep credentials out of every task and hooks out
 * of sandboxed ones.
 */
export async function permissionSettings(task: Task): Promise<PermissionSettings> {
  const own = await setiRules(task)
  return composeRules({
    builtIn: own.builtIn,
    sandboxed: own.sandboxed,
    hostNetwork: own.hostNetwork ?? false,
    mergeHold: own.mergeHold ?? false,
    stored: [{ behavior: 'allow', rule: own.workspace }, ...own.stored],
    fixedDeny: own.fixedDeny,
  })
}

const GUARDED_SETI = ['credentials', 'dev-credentials']

/** Where the task's agent may remove trees, and the credentials it never writes under. */
export function guardScope(task: Task, sandboxed: boolean, sandboxDirs: SandboxDirs | null = null): GuardScope {
  const ctx = sandboxContext()
  return {
    home: ctx.home,
    sandboxed,
    hostNetwork: sandboxed && task.host_network,
    sandboxDirs,
    roots: [task.cwd, ...extraDirs(task), agentPaths(task).files],
    protectedDirs: [
      ...GUARDED_HOME.map((dir) => path.join(ctx.home, dir)),
      ...setiHomePaths(ctx).flatMap((home) => GUARDED_SETI.map((dir) => path.join(home, dir))),
    ],
  }
}
