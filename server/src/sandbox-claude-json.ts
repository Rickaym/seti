import fs from 'node:fs'
import { hostMatches, isRecord, type GrantConnection } from '@seti/shared'
import { replaceFile } from './mcp-oauth.js'
import { urlSecret } from './mcp-url-secret.js'

/** Keys of ~/.claude.json a sandbox gets: onboarding state and the account profile, no keys. */
const KEPT_KEYS = [
  'hasCompletedOnboarding',
  'lastOnboardingVersion',
  'userID',
  'firstStartTime',
  'oauthAccount',
  'theme',
]

type Json = Record<string, unknown>

function readJson(file: string): Json {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

const isEmpty = (value: unknown) => value === undefined || (isRecord(value) && Object.keys(value).length === 0)

const urlProblem = (server: Json) => (typeof server.url === 'string' ? urlSecret(server.url) : null)

/** An MCP server that carries no secret of its own: no env, headers, or URL that can hold a key. */
function secretFree(server: unknown): boolean {
  return isRecord(server) && isEmpty(server.env) && isEmpty(server.headers) && urlProblem(server) === null
}

/** A remote server's transport and URL, when it is one and its URL holds nothing like a key. */
function remoteServer(server: unknown): { type: 'http' | 'sse'; url: string } | null {
  if (!isRecord(server) || (server.type !== 'http' && server.type !== 'sse') || typeof server.url !== 'string') {
    return null
  }
  return urlProblem(server) === null ? { type: server.type, url: server.url } : null
}

/** Whether a header of one of the connections covers a host, so the proxy adds its keys. */
export const headerCovers =
  (connections: readonly GrantConnection[]) =>
  (host: string): boolean =>
    connections.some((each) => each.header !== null && each.hosts.some((pattern) => hostMatches(pattern, host)))

/** Why the sandbox leaves a configured server out, and whether a sign-in would let it in. */
export interface SandboxGap {
  reason: string
  signIn: boolean
}

const KEYS_REASON =
  'It is configured with keys, which stay outside the sandbox. Sign in to it with OAuth, or add a ' +
  "connection with a header for its host to the agent's credential."

const ENV_REASON =
  'Its environment holds values, which stay outside the sandbox. Turn on Host beside it in Settings, MCP servers.'

const MOVE_KEY = "Move the key into a connection with a header for its host in the agent's credential."

const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).hostname : url)

/**
 * Why the sandbox leaves a configured MCP server out, or null when it gets the server: as it is
 * when it carries no secret, else as transport and URL when the proxy adds its keys, by the
 * host's OAuth sign-in or a header rule of the agent's credential. A URL that can carry a key
 * keeps it out either way, since the URL itself would enter the sandbox.
 */
export function sandboxGap(
  name: string,
  server: unknown,
  signedIn: ReadonlySet<string>,
  covered: (host: string) => boolean = () => false,
): SandboxGap | null {
  if (!isRecord(server)) {
    return { reason: 'Seti cannot read its config.', signIn: false }
  }
  const url = urlProblem(server)
  if (url !== null) {
    return { reason: `${url.charAt(0).toUpperCase()}${url.slice(1)}. ${MOVE_KEY}`, signIn: false }
  }
  if (secretFree(server)) {
    return null
  }
  const remote = remoteServer(server)
  if (remote === null) {
    return { reason: ENV_REASON, signIn: false }
  }
  return signedIn.has(name) || covered(hostOf(remote.url)) ? null : { reason: KEYS_REASON, signIn: true }
}

/**
 * The MCP servers a sandbox may start: those configured without secrets as they are, and as
 * transport and URL only those the proxy authenticates. Servers the task turned off stay out.
 */
export function sandboxServers(
  servers: unknown,
  signedIn: ReadonlySet<string>,
  denied: ReadonlySet<string> = new Set(),
  covered: (host: string) => boolean = () => false,
): Json {
  if (!isRecord(servers)) {
    return {}
  }
  return Object.fromEntries(
    Object.entries(servers).flatMap(([name, server]): [string, unknown][] => {
      if (denied.has(name) || sandboxGap(name, server, signedIn, covered) !== null) {
        return []
      }
      return [[name, secretFree(server) ? server : remoteServer(server)]]
    }),
  )
}

export interface ClaudeJsonScope {
  /** Names of the MCP servers the host signed in to with OAuth. */
  signedIn: ReadonlySet<string>
  /** Project keys whose local MCP servers the sandbox gets, such as the task directory. */
  projects: readonly string[]
  /** Names of the MCP servers the task turned off. */
  denied?: ReadonlySet<string>
  /** Hosts a header rule of the task's profile covers; their servers go in without their keys. */
  covered?: (host: string) => boolean
  /** Local servers of other directories the task turned on, added as user servers. */
  borrowed?: Json
}

function projectServers(host: Json, sandbox: Json, scope: ClaudeJsonScope): Json | undefined {
  const hostProjects = isRecord(host.projects) ? host.projects : {}
  const own = isRecord(sandbox.projects) ? { ...sandbox.projects } : {}
  for (const key of scope.projects) {
    const hostEntry = hostProjects[key]
    const servers = sandboxServers(
      isRecord(hostEntry) ? hostEntry.mcpServers : undefined,
      scope.signedIn,
      scope.denied,
      scope.covered,
    )
    const current = own[key]
    if (isRecord(current) || Object.keys(servers).length > 0) {
      own[key] = { ...(isRecord(current) ? current : {}), mcpServers: servers }
    }
  }
  return Object.keys(own).length > 0 ? own : undefined
}

/**
 * Writes the ~/.claude.json a sandbox sees: what Claude Code wrote there in earlier sessions of
 * the task, refreshed from the host's parsed config with its onboarding state, account profile
 * and the MCP servers the sandbox may start. API keys, OAuth tokens, project history and other
 * secrets never reach it.
 */
export function sandboxClaudeJson(
  host: Json,
  sandboxFile: string,
  scope: ClaudeJsonScope = { signedIn: new Set(), projects: [] },
): void {
  const sandbox = readJson(sandboxFile)
  const next: Json = { ...sandbox, hasCompletedOnboarding: true }
  for (const key of KEPT_KEYS) {
    if (key in host) {
      next[key] = host[key]
    }
  }
  const user = { ...scope.borrowed, ...(isRecord(host.mcpServers) ? host.mcpServers : {}) }
  next.mcpServers = sandboxServers(user, scope.signedIn, scope.denied, scope.covered)
  const projects = projectServers(host, sandbox, scope)
  if (projects !== undefined) {
    next.projects = projects
  }
  delete next.primaryApiKey
  delete next.customApiKeyResponses
  replaceFile(sandboxFile, `${JSON.stringify(next, null, 2)}\n`, 0o600)
}
