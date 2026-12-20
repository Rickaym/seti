import {
  DEFAULT_PROFILE_ID,
  type AccountLimit,
  CLAUDE_TOKEN_ACCOUNT,
  customEndpointName,
  endpointHost,
  type AccountStatus,
  type Task,
} from '@seti/shared'
import { claudeKey, type ClaudeAccount, type KeyAccount, type LimitAgent } from './account-limits.js'
import { hostLoginKey } from './claude-logins.js'
import { tasks } from './db.js'
import { providerKeyConnection, providerKeyConnections } from './provider-key.js'
import { loginRows } from './store/claude-logins.js'
import { codexSettings } from './store/codex-settings.js'
import { geminiSettings } from './store/gemini-settings.js'
import { endpointRows } from './store/model-endpoints.js'
import { profileAccounts } from './store/profile-logins.js'
import { sandboxPolicy } from './store/sandbox.js'

/** The key of the login Claude Code on this machine uses now; null when it is signed out. */
export function hostAccountKey(): string | null {
  const identity = hostLoginKey()
  return identity === null ? null : claudeKey(identity)
}

/** The saved Claude logins and, when it is not one of them, the login Claude Code uses now. */
export async function claudeAccounts(status: AccountStatus, hostKey: string | null): Promise<ClaudeAccount[]> {
  const saved = (await loginRows.list()).map((row) => ({
    key: claudeKey(row.identity),
    login_id: row.id,
    name: row.name,
    email: row.email,
    plan: row.plan,
    in_use: row.id === status.logins.active_id,
  }))
  if (hostKey === null || saved.some((login) => login.in_use)) {
    return saved
  }
  const unsaved = {
    key: hostKey,
    login_id: null,
    name: null,
    email: status.logins.unsaved?.email ?? status.account?.email ?? null,
    plan: status.account?.subscription_type ?? null,
    in_use: true,
  }
  return [unsaved, ...saved]
}

interface Signing {
  profiles: Awaited<ReturnType<typeof profileAccounts>>
  codex: AccountLimit[]
  hostKey: string | null
  tokenSince: string | null
  sandboxOn: boolean
}

function claudeAccount(task: Task, signing: Signing): string | null {
  const assigned = signing.profiles.get(`claude:${task.profile_id}`)
  const sandboxed = task.sandbox && signing.sandboxOn
  if ((sandboxed || task.unsandboxed_proxy) && assigned !== undefined) {
    return assigned.identity === null ? null : claudeKey(assigned.identity)
  }
  return sandboxed && signing.tokenSince !== null ? CLAUDE_TOKEN_ACCOUNT : signing.hostKey
}

/** The key of the account an agent signs in with, or null when it has none to sign in with. */
async function accountOf(task: Task, signing: Signing): Promise<string | null> {
  if (task.runtime === 'claude') {
    return claudeAccount(task, signing)
  }
  const endpoint = task.runtime === 'codex' ? customEndpointName(task.requested_model) : null
  if (endpoint !== null) {
    return `endpoint:${endpoint}`
  }
  if (task.runtime === 'codex') {
    const login = signing.profiles.get(`codex:${task.profile_id}`)?.login_id ?? null
    const selected =
      signing.codex.find((row) => (task.profile_id === DEFAULT_PROFILE_ID ? row.in_use : row.login_id === login)) ??
      signing.codex.find((row) => row.login_id === null)
    if (selected !== undefined) {
      return selected.key
    }
  }
  const key = await providerKeyConnection(task, task.runtime === 'codex' ? 'openai' : 'google')
  return key === null ? null : `${task.runtime}:${key.id}`
}

/** The agents not archived, each with the key of the account it signs in with. */
export async function limitAgents(
  hostKey: string | null,
  tokenSince: string | null,
  codex: AccountLimit[] = [],
): Promise<LimitAgent[]> {
  const signing = {
    profiles: await profileAccounts(),
    codex,
    hostKey,
    tokenSince,
    sandboxOn: (await sandboxPolicy.get()).enabled,
  }
  const live = await tasks.list()
  const accounts = await Promise.all(live.map(async (task) => accountOf(task, signing)))
  return live.flatMap((task, i) => {
    const account = accounts[i] ?? null
    return account === null ? [] : [{ id: task.id, title: task.title, account }]
  })
}

/** The accounts that sign in with a key: Codex's and Gemini's while on, and every endpoint. */
export async function keyAccounts(): Promise<KeyAccount[]> {
  const [codex, gemini, endpoints] = await Promise.all([codexSettings.get(), geminiSettings.get(), endpointRows.list()])
  const keys = async (on: boolean, provider: 'openai' | 'google') => (on ? providerKeyConnections(provider) : [])
  const [openai, google] = await Promise.all([keys(codex.enabled, 'openai'), keys(gemini.enabled, 'google')])
  return [
    ...openai.map((c) => ({
      key: `codex:${c.id}`,
      runtime: 'codex' as const,
      label: c.name,
      detail: 'OpenAI API key',
    })),
    ...google.map((c) => ({
      key: `gemini:${c.id}`,
      runtime: 'gemini' as const,
      label: c.name,
      detail: 'Gemini API key',
    })),
    ...endpoints.map((e) => ({
      key: `endpoint:${e.name}`,
      runtime: 'endpoint' as const,
      label: e.name,
      detail: `Custom endpoint at ${endpointHost(e.base_url)}`,
    })),
  ]
}
