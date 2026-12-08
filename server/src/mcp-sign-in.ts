import fs from 'node:fs'
import path from 'node:path'
import { type CapabilitiesSnapshot, isRecord, type McpConfigScope, mcpSignIn } from '@seti/shared'
import { ownProjects, readHostConfig } from './mcp-borrowed.js'
import { directRedirectUri } from './mcp-callback-address.js'
import { needsClientSecret } from './mcp-connector-list.js'
import { holdsToken, type McpTokens } from './mcp-oauth.js'
import { mcpTokens } from './sandbox-mcp.js'

type Json = Record<string, unknown>

export const hasClientId = (config: unknown): boolean =>
  isRecord(config) &&
  isRecord(config.oauth) &&
  typeof config.oauth.clientId === 'string' &&
  config.oauth.clientId !== ''

const serversOf = (entry: unknown): Json => (isRecord(entry) && isRecord(entry.mcpServers) ? entry.mcpServers : {})

function readMcpJson(dir: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, '.mcp.json'), 'utf8'))
  } catch {
    return null
  }
}

/** Entries a session in `cwd` gets whose user, local or project config names an OAuth client ID. */
function clientIdConfigs(cwd: string, host: Json): [string, Json][] {
  const dirs = ownProjects(cwd)
  const projects = isRecord(host.projects) ? host.projects : {}
  const configs = [host, ...dirs.map((dir) => projects[dir]), ...dirs.map(readMcpJson)].map(serversOf)
  return configs.flatMap((servers) =>
    Object.entries(servers).flatMap(([name, config]) =>
      hasClientId(config) && isRecord(config) ? [[name, config]] : [],
    ),
  ) as [string, Json][]
}

function scopeSource(scope: McpConfigScope, cwd: string, host: Json): unknown {
  if (scope === 'user') {
    return host
  }
  if (scope === 'project') {
    return readMcpJson(cwd)
  }
  return isRecord(host.projects) ? host.projects[cwd] : null
}

/** A server's entry in one config scope as Claude Code stores it; null when that scope lacks it. */
export function configEntry(
  name: string,
  scope: McpConfigScope,
  cwd: string,
  host: Json = readHostConfig(),
): Json | null {
  const entry = serversOf(scopeSource(scope, cwd, host))[name]
  return isRecord(entry) ? entry : null
}

export const clientIdServers = (cwd: string, host: Json = readHostConfig()): Set<string> =>
  new Set(clientIdConfigs(cwd, host).map(([name]) => name))

/** Servers with an OAuth client ID whose sign-in needs a client secret that Claude Code lacks. */
export function secretMissingServers(cwd: string, host: Json, stored: ReadonlySet<string>): Set<string> {
  const missing = clientIdConfigs(cwd, host).filter(
    ([name, config]) => needsClientSecret(config.url) && !stored.has(name),
  )
  return new Set(missing.map(([name]) => name))
}

export const tokenServers = (tokens: McpTokens = mcpTokens): Set<string> =>
  new Set(
    tokens
      .logins()
      .filter(holdsToken)
      .map((login) => login.name),
  )

/** Servers signed in with an access token and no refresh token anywhere, so it cannot renew. */
export function shortSignIns(tokens: McpTokens = mcpTokens): Set<string> {
  const logins = tokens.logins()
  const renewable = new Set(logins.filter((login) => login.refreshToken !== undefined).map((login) => login.name))
  return new Set(
    logins.filter((login) => login.accessToken !== undefined && !renewable.has(login.name)).map((login) => login.name),
  )
}

/** What the host's Claude Code config and credentials say about each server's sign-in. */
export interface SignInFacts {
  clientIds: ReadonlySet<string>
  tokens: ReadonlySet<string>
  secretsMissing: ReadonlySet<string>
  shortLived: ReadonlySet<string>
  /** Seti's callback for a direct sign-in; null while Seti has no address of its own. */
  redirectUri: string | null
}

function hostFacts(cwd: string, tokens: McpTokens = mcpTokens): SignInFacts {
  const host = readHostConfig()
  return {
    clientIds: clientIdServers(cwd, host),
    tokens: tokenServers(tokens),
    secretsMissing: secretMissingServers(cwd, host, tokens.secretServers()),
    shortLived: shortSignIns(tokens),
    redirectUri: directRedirectUri(),
  }
}

/** The snapshot with each server's status and sign-in following the host's client IDs and tokens. */
export function withSignIn(
  snapshot: CapabilitiesSnapshot,
  facts: SignInFacts = hostFacts(snapshot.cwd),
): CapabilitiesSnapshot {
  return {
    ...snapshot,
    servers: snapshot.servers.map((server) => ({
      ...server,
      ...mcpSignIn({
        status: server.status,
        transport: server.transport?.type ?? null,
        clientId: facts.clientIds.has(server.name),
        tokenStored: facts.tokens.has(server.name),
      }),
      ...(facts.secretsMissing.has(server.name) ? { client_secret_missing: true } : {}),
      ...(facts.shortLived.has(server.name) ? { short_sign_in: true } : {}),
      ...(facts.clientIds.has(server.name) ? { redirect_uri: facts.redirectUri } : {}),
    })),
  }
}
