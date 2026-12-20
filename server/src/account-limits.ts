import { createHash } from 'node:crypto'
import {
  AGENTS_LISTED,
  CLAUDE_TOKEN_ACCOUNT,
  tightestWindow,
  type AccountLimit,
  type LimitRuntime,
  type LimitSource,
  type UsageWindow,
} from '@seti/shared'

/** One plan reading of an account: its windows, where they came from and when. */
export interface LimitReading {
  windows: UsageWindow[]
  source: LimitSource
  read_at: string
}

/** A Claude login Seti knows: saved, or the unsaved one Claude Code uses now. */
export interface ClaudeAccount {
  key: string
  /** The saved login's id; null for an unsaved one. */
  login_id: string | null
  /** The saved login's name; null for an unsaved one. */
  name: string | null
  email: string | null
  plan: string | null
  in_use: boolean
}

/** An account that signs in with a key, which no runtime reports plan limits for. */
export interface KeyAccount {
  key: string
  runtime: Exclude<LimitRuntime, 'claude'>
  label: string
  detail: string
}

export interface LimitAgent {
  id: string
  title: string
  /** The key of the account it signs in with. */
  account: string
}

export interface LimitInputs {
  codex?: AccountLimit[]
  logins: ClaudeAccount[]
  /** The live reading of the login in use, and why there is none when there is not. */
  host: { reading: LimitReading | null; note: string | null }
  /** The long-lived Claude token, when one is stored, and what agents' turns reported of it. */
  token: { reading: LimitReading | null } | null
  keyed: KeyAccount[]
  /** The last reading kept for each account, by key. */
  kept: ReadonlyMap<string, LimitReading>
  agents: LimitAgent[]
}

/** An opaque key for a Claude login: a digest of Claude Code's own account and org ids. */
export const claudeKey = (identity: string): string =>
  `claude:${createHash('sha256').update(identity).digest('hex').slice(0, 16)}`

const EMAIL = /^([^@\s]+)@([^@\s]+)$/

/** An email shown by its first two characters and its domain, as in `ri...@example.com`. */
export function maskEmail(email: string): string {
  const match = EMAIL.exec(email.trim())
  if (match === null) {
    return email.length <= 2 ? email : `${email.slice(0, 2)}...`
  }
  const [, local = '', domain = ''] = match
  return `${local.slice(0, 2)}...@${domain}`
}

/** A name the user chose, masked when it is an email, as an autonamed login's is. */
const safeName = (name: string) => (EMAIL.test(name.trim()) ? maskEmail(name) : name)

/** A plan as Claude names it, such as Max for `max` or `claude_max`. */
export function planLabel(plan: string | null): string | null {
  const bare = plan?.replace(/^claude[\s_]+/i, '').trim() ?? ''
  return bare === '' ? null : `${bare.charAt(0).toUpperCase()}${bare.slice(1)}`
}

const NOT_READ = "Seti reads a login's limits while Claude Code on this machine uses it, and has not read this one yet."
const KEPT = 'Read while Claude Code used this login; switch to it to read it again.'
const TOKEN_UNREAD = "Claude reports this token's limits only in agents' turns, and no turn has reported them yet."

const KEY_NOTES: Record<KeyAccount['runtime'], string> = {
  codex: 'OpenAI reports no plan limits for an API key: the rate limit notice Codex gets for one is empty.',
  gemini: 'Gemini CLI reads quota only for a Google account sign-in, and reports none for an API key.',
  endpoint: 'A custom endpoint reports no limits Seti can read.',
}

function usersOf(key: string, agents: readonly LimitAgent[]): Pick<AccountLimit, 'agents' | 'agent_count'> {
  const using = agents.filter((agent) => agent.account === key)
  return { agents: using.slice(0, AGENTS_LISTED).map(({ id, title }) => ({ id, title })), agent_count: using.length }
}

const withReading = (reading: LimitReading | null) => ({
  windows: reading?.windows ?? [],
  source: reading?.source ?? null,
  read_at: reading?.read_at ?? null,
})

function detailOf(...parts: (string | null)[]): string | null {
  const shown = parts.filter((part) => part !== null)
  return shown.length === 0 ? null : shown.join(', ')
}

function claudeLimit(login: ClaudeAccount, inputs: LimitInputs): AccountLimit {
  const kept = inputs.kept.get(login.key) ?? null
  const live = login.in_use ? inputs.host.reading : null
  const reading = live ?? (kept === null ? null : { ...kept, source: 'kept' as const })
  const email = login.email === null ? null : maskEmail(login.email)
  const plan = planLabel(login.plan)
  let note: string | null = null
  if (login.in_use && live === null) {
    note = inputs.host.note
  } else if (!login.in_use) {
    note = reading === null ? NOT_READ : KEPT
  }
  return {
    key: login.key,
    runtime: 'claude',
    label: login.name === null ? (email ?? 'Claude login') : safeName(login.name),
    detail: detailOf(plan, login.name === null ? null : email),
    in_use: login.in_use,
    login_id: login.login_id,
    ...withReading(reading),
    note,
    ...usersOf(login.key, inputs.agents),
  }
}

function tokenLimit(reading: LimitReading | null, inputs: LimitInputs): AccountLimit {
  const shown = reading ?? inputs.kept.get(CLAUDE_TOKEN_ACCOUNT) ?? null
  return {
    key: CLAUDE_TOKEN_ACCOUNT,
    runtime: 'claude',
    label: 'Claude token',
    detail: 'Long-lived token for sandboxed agents',
    in_use: false,
    login_id: null,
    ...withReading(shown),
    note: shown === null ? TOKEN_UNREAD : null,
    ...usersOf(CLAUDE_TOKEN_ACCOUNT, inputs.agents),
  }
}

const keyLimit = (account: KeyAccount, agents: readonly LimitAgent[]): AccountLimit => ({
  key: account.key,
  runtime: account.runtime,
  label: account.label,
  detail: account.detail,
  in_use: false,
  login_id: null,
  ...withReading(null),
  note: KEY_NOTES[account.runtime],
  ...usersOf(account.key, agents),
})

const fullest = (account: AccountLimit) => tightestWindow(account.windows)?.utilization ?? -1

/** Those nearest a limit first, then the login in use, then by label. */
function nearestFirst(a: AccountLimit, b: AccountLimit): number {
  if (fullest(a) !== fullest(b)) {
    return fullest(b) - fullest(a)
  }
  return a.in_use === b.in_use ? a.label.localeCompare(b.label) : Number(b.in_use) - Number(a.in_use)
}

/** Every account once, each with its reading or the reason it has none. */
export function buildAccountLimits(inputs: LimitInputs): AccountLimit[] {
  const seen = new Set<string>()
  const once = (account: AccountLimit) => {
    if (seen.has(account.key)) {
      return []
    }
    seen.add(account.key)
    return [account]
  }
  return [
    ...inputs.logins.flatMap((login) => once(claudeLimit(login, inputs))),
    ...(inputs.token === null ? [] : once(tokenLimit(inputs.token.reading, inputs))),
    ...(inputs.codex ?? []).flatMap((account) => once({ ...account, ...usersOf(account.key, inputs.agents) })),
    ...inputs.keyed.flatMap((account) => once(keyLimit(account, inputs.agents))),
  ].toSorted(nearestFirst)
}
