import os from 'node:os'
import {
  isRemovableScope,
  type AuditDetail,
  type AuditKind,
  type McpConfigScope,
  type McpServer,
  type McpServerChange,
  type McpServerRequest,
  type McpAuthStart,
} from '@seti/shared'
import { audit } from './audit.js'
import { capabilityCache } from './capabilities.js'
import { repos, tasks } from './db.js'
import { refuseAgent, refuseDelegates } from './ea-guard.js'
import { errorText } from './error-text.js'
import { HttpError } from './http.js'
import { taskMcpSession } from './mcp-access.js'
import { mcpAuth } from './mcp-auth.js'
import { serverDir } from './mcp-borrowed.js'
import { callbackUri } from './mcp-callback-address.js'
import { mcpConfig } from './mcp-config.js'
import { DirectUnavailable } from './mcp-direct-oauth.js'
import { browserOwner, directSignIn } from './mcp-direct.js'
import { forgetRemovedMcpServer } from './mcp-presence.js'
import { configEntry, withSignIn } from './mcp-sign-in.js'

/** The directory a scope's MCP config lives in: a registered repo's checkout, else the home. */
export async function scopeCwd(repoId: string | undefined): Promise<string> {
  if (repoId === undefined) {
    return os.homedir()
  }
  const repo = await repos.get(repoId)
  if (!repo) {
    throw new HttpError(404, 'Repo not found')
  }
  return repo.path
}

const findServer = (servers: McpServer[], name: string): McpServer => {
  const server = servers.find((s) => s.name === name)
  if (!server) {
    throw new HttpError(404, `No MCP server named ${name} in this scope`)
  }
  return server
}

/** The server in the asked scope, else in a probed directory that has it, with that directory. */
async function locate(name: string, repoId: string | undefined): Promise<{ server: McpServer; cwd: string }> {
  const cwd = await scopeCwd(repoId)
  const own = withSignIn(await capabilityCache.refresh(cwd)).servers.find((s) => s.name === name)
  if (own !== undefined) {
    return { server: own, cwd }
  }
  const elsewhere = capabilityCache.all().find((snapshot) => snapshot.servers.some((s) => s.name === name))
  if (elsewhere === undefined) {
    throw new HttpError(404, `No MCP server named ${name} in this scope`)
  }
  return {
    server: findServer(withSignIn(await capabilityCache.refresh(elsewhere.cwd)).servers, name),
    cwd: elsewhere.cwd,
  }
}

const ADD_SECRET = "enter it on the server's card in Settings, MCP servers"

function assertCanSignIn(server: McpServer): void {
  if (server.client_secret_missing === true) {
    throw new HttpError(409, `${server.name} needs its OAuth client secret before sign-in: ${ADD_SECRET}`)
  }
  if (server.status === 'connected' && server.sign_in === 'none') {
    throw new HttpError(409, `${server.name} is already connected`)
  }
  const type = server.transport?.type
  if (type !== 'http' && type !== 'sse' && type !== 'claudeai-proxy') {
    throw new HttpError(409, 'Only HTTP, SSE and claude.ai servers sign in with OAuth')
  }
}

/** Name, scope and transport only: never URLs, headers, env values or callback codes. */
export async function auditMcp(kind: AuditKind, server: string | null, summary: string, detail: AuditDetail = {}) {
  await audit.record({
    actor: 'user',
    kind,
    subject_type: 'mcp_server',
    subject_id: server,
    summary,
    detail: { server, ...detail },
  })
}

const failureText = (e: unknown) => errorText(e)

/** Adds a server to agents' configuration; agents never do, since its host joins the sandbox. */
export async function addMcpServer(input: McpServerRequest): Promise<McpServerChange> {
  refuseAgent('add MCP servers')
  const change = await mcpConfig.add(input, await scopeCwd(input.repo_id))
  await auditMcp('mcp.server_added', input.name, `Added MCP server ${input.name} (${input.scope} scope)`, {
    scope: input.scope,
    transport: input.transport,
    oauth_client: input.transport !== 'stdio' && input.oauth !== undefined,
  })
  return change
}

export async function removeMcpServer(
  name: string,
  scope: McpConfigScope,
  repoId: string | undefined,
): Promise<McpServerChange> {
  const change = await mcpConfig.remove(name, scope, await scopeCwd(repoId))
  await auditMcp('mcp.server_removed', name, `Removed MCP server ${name} (${scope} scope)`, { scope })
  await forgetRemovedMcpServer(name)
  return change
}

/** A sign-in from the user's own page: where to come back to, or the paste box asked for. */
interface SignInOptions {
  returnTo?: string
  paste?: boolean
  /** The origin of Seti's page that started it, from `startOrigin`; null when unknown. */
  origin?: string | null
}

interface SignInTarget {
  name: string
  cwd: string
  detail: AuditDetail
}

/** The server as the host probe sees it, which must offer a sign-in. */
async function hostTarget(name: string, repoId: string | undefined): Promise<SignInTarget> {
  const { server, cwd } = await locate(name, repoId)
  assertCanSignIn(server)
  return { name: server.name, cwd, detail: { scope: server.scope, transport: server.transport?.type ?? null } }
}

/**
 * The server as the agent's latest session has it, signed in where the agent's config comes from
 * so the token lands under the key its session reads; null when that session needs no sign-in.
 */
async function agentTarget(name: string, taskId: string): Promise<SignInTarget | null> {
  const task = await tasks.get(taskId)
  if (task === undefined) {
    throw new HttpError(404, 'Task not found')
  }
  const session = await taskMcpSession(task, name)
  if (session === null || session.sign_in === 'none') {
    return null
  }
  return { name, cwd: await serverDir(task, name), detail: { task: task.id, session: session.status } }
}

/**
 * Starts an OAuth sign-in to a server that offers one; the result holds the link to open. From an
 * agent's access, the agent's own session decides: the host probe may connect where it fails.
 */
export async function startMcpSignIn(
  name: string,
  repoId: string | undefined,
  taskId?: string,
  options: SignInOptions = {},
): Promise<McpAuthStart> {
  const target = (taskId === undefined ? null : await agentTarget(name, taskId)) ?? (await hostTarget(name, repoId))
  const owner = browserOwner()
  let fallback: string | null = null
  if (owner !== null && options.paste !== true) {
    const scope = taskId === undefined ? `repo:${repoId ?? ''}` : `task:${taskId}`
    try {
      const returnTo = options.returnTo ?? '/'
      const origin = options.origin ?? null
      const redirectUri = origin === null ? null : callbackUri(origin)
      const started = await directSignIn.start({
        name: target.name,
        cwd: target.cwd,
        scope,
        owner,
        returnTo,
        redirectUri,
      })
      const summary = `Started a sign-in to MCP server ${target.name} that returns to Seti`
      await auditMcp('mcp.signin_started', target.name, summary, { ...target.detail, direct: true })
      return started
    } catch (e) {
      fallback = e instanceof DirectUnavailable ? e.message : 'Seti could not prepare a sign-in that returns here.'
    }
  }
  try {
    const started = await mcpAuth.start(target.name, target.cwd)
    await auditMcp('mcp.signin_started', target.name, `Started sign-in to MCP server ${target.name}`, target.detail)
    return { ...started, fallback_reason: started.callback_expected ? fallback : null }
  } catch (e) {
    const summary = `Sign-in to ${target.name} failed: ${failureText(e)}`
    await auditMcp('mcp.signin_failed', target.name, summary, target.detail)
    throw e
  }
}

/** Stores the secret of a server's own OAuth client with Claude Code; only the user does this. */
export async function setMcpClientSecret(name: string, secret: string, repoId: string | undefined) {
  refuseDelegates("set an MCP server's client secret")
  const { server, cwd } = await locate(name, repoId)
  const scope = server.scope
  const entry = isRemovableScope(scope) ? configEntry(server.name, scope, cwd) : null
  if (!isRemovableScope(scope) || entry === null) {
    throw new HttpError(409, `${server.name} is not in a Claude Code config file Seti can change`)
  }
  const change = await mcpConfig.setSecret({ name: server.name, scope, entry }, secret, cwd)
  await auditMcp('mcp.client_secret_set', server.name, `Set the OAuth client secret of MCP server ${server.name}`, {
    scope,
  })
  await capabilityCache.refresh(cwd)
  return change
}

/** Cancels a sign-in that waits for its callback. */
export async function cancelMcpSignIn(sessionId: string): Promise<void> {
  const server = mcpAuth.serverOf(sessionId)
  if (!mcpAuth.cancel(sessionId)) {
    throw new HttpError(404, 'Sign-in session not found')
  }
  await auditMcp('mcp.signin_cancelled', server, `Cancelled sign-in to ${server ?? 'an MCP server'}`)
}

/** Probes the scope again and reports how the server connects now. */
export async function reconnectMcpServer(name: string, repoId: string | undefined): Promise<McpServer> {
  const snapshot = withSignIn(await capabilityCache.refresh(await scopeCwd(repoId)))
  const server = findServer(snapshot.servers, name)
  await auditMcp('mcp.server_reconnected', server.name, `Reconnected MCP server ${server.name}: ${server.status}`, {
    scope: server.scope,
    transport: server.transport?.type ?? null,
    status: server.status,
  })
  return server
}
