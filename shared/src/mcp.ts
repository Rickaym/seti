import { z } from 'zod'

export const MCP_CONFIG_SCOPES = ['user', 'local', 'project'] as const
export type McpConfigScope = (typeof MCP_CONFIG_SCOPES)[number]

export const MCP_ADD_TRANSPORTS = ['http', 'sse', 'stdio'] as const
export type McpAddTransport = (typeof MCP_ADD_TRANSPORTS)[number]

export const isRemovableScope = (scope: string | null): scope is McpConfigScope =>
  MCP_CONFIG_SCOPES.some((s) => s === scope)

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1'])

/** Why a pasted OAuth redirect cannot be submitted, or null when it looks like a local callback. */
export function callbackUrlIssue(raw: string): string | null {
  if (!URL.canParse(raw)) {
    return 'Paste the full address, starting with http://localhost'
  }
  const url = new URL(raw)
  if (url.protocol !== 'http:' || !LOOPBACK_HOSTS.has(url.hostname)) {
    return 'The address must start with http://localhost or http://127.0.0.1'
  }
  if (!url.searchParams.has('code') || !url.searchParams.has('state')) {
    return 'The address has no code and state; copy it after approving access'
  }
  return null
}

/** The Seti path a direct sign-in returns to: one of Seti's own pages, never another site. */
export const returnPath = z
  .string()
  .max(500)
  .regex(/^\/(?![/\\])[^\s]*$/, 'return_to must be a path on Seti')

/** The query name on a Seti page that carries a finished sign-in's one-time result id. */
export const SIGNED_IN_PARAM = 'signed_in'

/** A finished sign-in's result id: 32 random bytes in base64url, shown once to its own browser. */
export const signInResultParams = z.object({ id: z.string().regex(/^[\w-]{43}$/) })

/** How a sign-in that came back into Seti ended, for the notice Seti shows once. */
export interface SignInDone {
  title: string
  message: string | null
}

/**
 * A sign-in's scope; from an agent's access, its task, whose session decides whether it is due.
 * `paste` asks for the sign-in that ends with pasting the address back, even where Seti could
 * take the sign-in back itself.
 */
export const mcpSignInInput = z.object({
  task_id: z.string().min(1).max(200).optional(),
  return_to: returnPath.optional(),
  paste: z.boolean().optional(),
})
export type McpSignInInput = z.infer<typeof mcpSignInInput>

export const mcpAuthCompleteInput = z.object({
  callback_url: z
    .string()
    .trim()
    .superRefine((value, ctx) => {
      const issue = callbackUrlIssue(value)
      if (issue !== null) {
        ctx.addIssue({ code: 'custom', message: issue })
      }
    }),
})
export type McpAuthCompleteInput = z.infer<typeof mcpAuthCompleteInput>

export interface McpAuthStart {
  session_id: string
  authorization_url: string
  /** False for claude.ai connectors: approving on claude.ai finishes the sign-in, nothing to paste. */
  callback_expected: boolean
  /** True when the provider sends the browser straight back to Seti, so there is nothing to paste. */
  direct: boolean
  /** Why this sign-in ends with pasting the address back; null when it returns on its own. */
  fallback_reason: string | null
}

export interface McpAuthDone {
  server: string
}

/**
 * Where a sign-in started from the asking page returns. `redirect_uri` is the exact address Seti
 * sends, null when it cannot return to this page. `refusal` says why a server with your own OAuth
 * client cannot sign in from this page, and where to open Seti instead; null when it can.
 */
export interface McpCallbackAddress {
  redirect_uri: string | null
  refusal: string | null
}

const NAME_PATTERN = /^[A-Za-z0-9_-]+$/
const HEADER_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/
const ENV_NAME_PATTERN = /^[A-Za-z_]\w*$/
const LINE_BREAK = /[\r\n\0]/

const pair = (pattern: RegExp, what: string) =>
  z.object({
    key: z.string().trim().regex(pattern, `${what} name is invalid`),
    value: z.string().refine((value) => !LINE_BREAK.test(value), `${what} value cannot contain line breaks`),
  })

const uniqueKeys = (pairs: { key: string }[]) => new Set(pairs.map((p) => p.key)).size === pairs.length

const common = {
  name: z.string().trim().regex(NAME_PATTERN, 'name may only contain letters, numbers, hyphens and underscores'),
  /** Local means Claude Code run in the home directory; a project scope belongs to a checkout. */
  scope: z.enum(['user', 'local']).default('user'),
}

/** A pre-registered OAuth app for a server that offers no dynamic client registration. */
export const mcpOAuthClient = z.object({
  client_id: z
    .string()
    .trim()
    .regex(/^[\w.:@-]{1,300}$/, 'client ID may not contain spaces or special characters'),
  client_secret: z
    .string()
    .max(1000)
    .refine((value) => !LINE_BREAK.test(value), 'client secret cannot contain line breaks')
    .optional(),
  callback_port: z.int('callback port must be a whole number').min(1024).max(65_535).optional(),
})
export type McpOAuthClient = z.infer<typeof mcpOAuthClient>

/** The client secret of a server's own OAuth client, for a server added without one. */
export const mcpClientSecretInput = z.object({
  client_secret: z
    .string()
    .trim()
    .min(1, 'client secret is required')
    .max(1000)
    .refine((value) => !LINE_BREAK.test(value), 'client secret cannot contain line breaks'),
})
export type McpClientSecretInput = z.infer<typeof mcpClientSecretInput>

const remote = z.object({
  ...common,
  transport: z.enum(['http', 'sse']),
  url: z.url({ protocol: /^https?$/, error: 'url must be an http or https URL' }),
  headers: z.array(pair(HEADER_NAME_PATTERN, 'Header')).default([]).refine(uniqueKeys, 'Header names must be unique'),
  oauth: mcpOAuthClient.optional(),
})

const stdio = z.object({
  ...common,
  transport: z.literal('stdio'),
  command: z.string().trim().min(1, 'command is required'),
  args: z.array(z.string().refine((arg) => !LINE_BREAK.test(arg), 'arguments cannot contain line breaks')).default([]),
  env: z
    .array(pair(ENV_NAME_PATTERN, 'Environment variable'))
    .default([])
    .refine(uniqueKeys, 'Environment variable names must be unique'),
})

export const mcpServerInput = z.discriminatedUnion('transport', [remote, stdio])
export type McpServerInput = z.input<typeof mcpServerInput>
export type McpServerRequest = z.output<typeof mcpServerInput>

export const mcpServerNameParam = z.object({ name: common.name })

export const mcpServerRemoveQuery = z.object({ scope: z.enum(MCP_CONFIG_SCOPES) })

export interface McpServerChange {
  name: string
  scope: McpConfigScope
}

/** An MCP server as Claude Code names it, such as clickup, plugin:slack:slack or claude.ai Gmail. */
export const mcpSelectionName = z
  .string()
  .trim()
  .min(1, 'server name is required')
  .max(200)
  .refine((name) => !/\p{Cc}/u.test(name), 'server names cannot contain control characters')

const MAX_MCP_CHOICES = 200

const mcpNames = z.array(mcpSelectionName).max(MAX_MCP_CHOICES).default([])

/** Servers an agent turns on or off against the defaults, by name; off wins a tie. */
export const mcpChoiceFields = { mcp_enabled: mcpNames, mcp_disabled: mcpNames }

export type McpChoices = Record<string, boolean>

export function toMcpChoices(fields: { mcp_enabled: readonly string[]; mcp_disabled: readonly string[] }): McpChoices {
  return {
    ...Object.fromEntries(fields.mcp_enabled.map((name) => [name, true])),
    ...Object.fromEntries(fields.mcp_disabled.map((name) => [name, false])),
  }
}

export function fromMcpChoices(choices: McpChoices): { mcp_enabled: string[]; mcp_disabled: string[] } {
  const names = (on: boolean) =>
    Object.keys(choices)
      .filter((name) => choices[name] === on)
      .toSorted((a, b) => a.localeCompare(b, 'en'))
  return { mcp_enabled: names(true), mcp_disabled: names(false) }
}

export const mcpDefaultInput = z.object({ enabled: z.boolean() })
export type McpDefaultInput = z.infer<typeof mcpDefaultInput>

export const mcpDefaultParams = z.object({ name: mcpSelectionName })

/** Whether a stdio server of the user's own config runs on the host; only the user sets it. */
export const mcpHostInput = z.strictObject({ on: z.boolean() })
export type McpHostInput = z.infer<typeof mcpHostInput>

/**
 * Where a stdio server of the user's own config runs: in each agent's sandbox (off), on the host
 * (on), or in the sandbox again because its config changed after the user turned it on.
 */
export type McpHostState = 'off' | 'on' | 'changed'

/**
 * A stdio server of the user's own config that offers Slack's tools, and whether the user marked
 * it as their Slack: off, on, or marked for a config entry that has changed since.
 */
export interface McpSlackClient {
  name: string
  state: McpHostState
}

/** What marking a server as the user's Slack means, as the user reads it before marking it. */
export const MCP_SLACK_CLIENT_NOTE =
  "Seti words this server's sends and reactions as Slack messages, lets you edit a message in place, and follows the threads it posts in. Mark it only if it is your Slack MCP server; a change to its command unmarks it."

/** What turning on Runs on the host means, as the user reads it before turning it on. */
export const MCP_HOST_WARNING =
  "Runs outside the sandbox and acts with your account's own reach. Agents get its tools, not its files or network, so you trust every tool it offers."

export const taskMcpInput = z.object(mcpChoiceFields)
export type TaskMcpInput = z.input<typeof taskMcpInput>

/** Where a server comes from, as the capability probe reports it. */
export type McpSelectionKind = 'config' | 'plugin' | 'connector'

/** A server new agents get unless they opt out, or leave out unless they opt in. */
export interface McpSelectionEntry {
  name: string
  kind: McpSelectionKind | null
  default_enabled: boolean
  /** The capability probe lists it; false for a default kept for a server no longer configured. */
  known: boolean
  /** The directories, as ~/path, whose local config alone has it; empty for every other server. */
  local_to: string[]
  /** Where it runs, for a stdio server of the user scope of the user's config; else null. */
  host: McpHostState | null
}

/** One server as an agent gets it: its default, the agent's own choice, and the outcome. */
export interface TaskMcpServer extends McpSelectionEntry {
  choice: boolean | null
  /** What the agent's credential sets for the server; null when its access set has no opinion. */
  credential: boolean | null
  enabled: boolean
  /** A local server of another directory, which the agent gets only when it is turned on. */
  borrowed: boolean
}

/** Whether a server runs for an agent: its choice, else its Default, else `fallback`. */
export const mcpEnabled = (
  name: string,
  defaults: Readonly<Record<string, boolean>>,
  choices: McpChoices,
  fallback = true,
) => choices[name] ?? defaults[name] ?? fallback

/** Where a local server of other directories comes from and whether agents elsewhere get it. */
export function localServerNote(localTo: readonly string[], defaultEnabled: boolean): string {
  const [first, ...rest] = localTo
  const from = rest.length === 0 ? (first ?? '') : `${first ?? ''} and ${String(rest.length)} more`
  return `From ${from}; ${defaultEnabled ? 'on by default' : 'off unless turned on'}`
}

/** What is configured for a messaging integration, independent of any one agent's grants. */
export interface IntegrationStatus {
  drivers?: IntegrationDriver[]
  provider: 'gmail' | 'slack' | 'whatsapp'
  /** Configured server names, without asserting a working sign-in or a paired device. */
  servers: string[]
  /** Matching WhatsApp programs with no active host grant, including changed pins. */
  host_required: string[]
  /** Live agent follows, including those waiting for reply delivery to be enabled. */
  following: number
  /** Any reply switch for this provider is on. Switches are global, not per server. */
  replies: boolean
  /** Group replies for WhatsApp, channel threads for Slack. */
  groups: boolean
  dms: boolean
  /** Last recorded message arrival, or last successful Gmail read, if any. */
  last_event_at: string | null
}

export interface IntegrationDriver {
  name: string
  source: 'plugin' | 'user'
  managed: boolean
  native?: boolean
  native_stale?: boolean
  native_tools?: string[]
  google_project?: string
  revision: string
}
export const integrationRuntimeInput = z.object({
  revision: z.string().regex(/^[a-f0-9]{64}$/u),
  native: z.boolean(),
})
export const integrationOwnerInput = z.object({
  provider: z.enum(['gmail', 'slack', 'whatsapp']),
  managed: z.boolean(),
  revision: z.string().regex(/^[a-f0-9]{64}$/u),
})
