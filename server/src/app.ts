import path from 'node:path'
import { serveStatic } from '@hono/node-server/serve-static'
import { ASSET_LINKS_PATH, PAIR_PAGE_PATH, SETI_HOSTNAMES, SHARE_HASH, SHARE_TARGET_PATH } from '@seti/shared'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import {
  accessGuard,
  createAccessVerifier,
  currentPublicHost,
  currentRequestSource,
  isOpenPath,
  isSameOrigin,
  needsOrigin,
  onAccessIdentity,
  onProofRefused,
  type AccessGuardOptions,
} from './access.js'
import { onAccessChanged } from './agent-access.js'
import { registerAgentContext } from './agent-context.js'
import { cancelWaitsOnArchive, deliverAgentWaits } from './agent-waits.js'
import { analyticsSurface, startAnalytics } from './analytics/start.js'
import { remindWhenAsking } from './asking-reminder.js'
import { briefOnReturn } from './attention-brief.js'
import { watchAway } from './away.js'
import { inBackground } from './background.js'
import { cacheHeaders } from './cache-headers.js'
import { setAfterProbe, setProbeLauncher } from './capabilities.js'
import { compressEventStreams } from './compress-events.js'
import { EA_SOCKET, PUBLIC_ACCESS, UI_DIST } from './config.js'
import { continuedPreface } from './crew/continue-on.js'
import { handoverBrief } from './crew/handover.js'
import { deviceRefused } from './device-scopes.js'
import { assetLinks } from './devices.js'
import { dreamPreface } from './dreams/preface.js'
import { watchDroppedPrompts } from './dropped-prompt.js'
import { watchBlocked, watchTurnEnd } from './ea-turn-watch.js'
import { jsonEtag } from './etag.js'
import { endStaleOpenSandbox } from './host-network.js'
import { fail, HttpError } from './http.js'
import { inputPreface } from './input-preface.js'
import { wakeAfterTurn, wakeWhenUnblocked } from './inputs.js'
import { defaultLocalAuth } from './local-auth.js'
import { loopbackHop } from './mcp-direct-callback.js'
import { forgetGoneServersLater } from './mcp-presence.js'
import { recordMemoryEvents } from './memory-notes.js'
import { connectModLogic } from './mods/logic/service.js'
import { modLogicHost } from './mods/logic-host.js'
import { logicOps } from './mods/ops/table.js'
import { startModTaskEvents } from './mods/task-events.js'
import { notifyStatusEvent, notifyTurnEnd } from './notifications.js'
import { PAIR_PAGE } from './pair-page.js'
import { watchPermissionTimeouts } from './permission-timeout.js'
import { discoverAfterTurn } from './pr-discovery.js'
import { stoppedPreface } from './process-stop.js'
import { knownPublicHosts, surfaceHost } from './public-addresses.js'
import { watchQuestionLifecycle } from './question-lifecycle.js'
import { noteTurnFinished } from './restart-resume.js'
import { settleLeftoversOnTurnStart } from './restart-waits.js'
import { checkMovedTurn, rootMovePreface } from './root-move-turn.js'
import { quotaPreface } from './root-quota.js'
import { accessRoutes } from './routes/access.js'
import { accountRoutes } from './routes/account.js'
import { agentExportRoutes, agentImportRoutes } from './routes/agent-file.js'
import { agentTerminalRoutes } from './routes/agent-terminal.js'
import { analyticsRoutes } from './routes/analytics.js'
import { archivedGuard, archiveRoutes, taskArchiveRoutes } from './routes/archive.js'
import { attentionRoutes } from './routes/attention.js'
import { auditRoutes } from './routes/audit.js'
import { authRoutes } from './routes/auth.js'
import { capabilityRoutes } from './routes/capabilities.js'
import { changeRequestRoutes } from './routes/change-requests.js'
import { taskChangeRoutes } from './routes/changes.js'
import { channelRoutes, eaChannelRoutes, taskChannelRoutes } from './routes/channels.js'
import { compactRoutes, taskCompactRoutes } from './routes/compact.js'
import { commandRoutes, taskComposerRoutes } from './routes/composer.js'
import { connectionRoutes } from './routes/connections.js'
import { contextRoutes, eaContextPackRoutes, taskContextRoutes } from './routes/context.js'
import { credentialRoutes, profileSummaryRoutes } from './routes/credentials.js'
import { deskListRoutes, deskRoutes } from './routes/desks.js'
import { deviceCallRoutes } from './routes/device-call.js'
import { auditRefusedProof, deviceRoutes } from './routes/devices.js'
import { dreamRoutes, taskDreamRoutes, trashRoutes, workspaceDreamRoutes } from './routes/dreams.js'
import { eaContextRoutes } from './routes/ea-context.js'
import { eaProviderRoutes } from './routes/ea-provider.js'
import { eaRelayRoutes } from './routes/ea-relays.js'
import { eaReplyRoutes } from './routes/ea-replies.js'
import { eaStateRoutes } from './routes/ea-state.js'
import { eaUsageRoutes } from './routes/ea-usage.js'
import { eaRoutes } from './routes/ea.js'
import { filePinRoutes } from './routes/file-pins.js'
import { taskFileRoutes, workspaceFileRoutes } from './routes/files.js'
import { historyRoutes } from './routes/history.js'
import { homeRoutes } from './routes/home.js'
import { hookRoutes } from './routes/hooks.js'
import { eaInboxRoutes } from './routes/inbox.js'
import { knowledgeRoutes } from './routes/knowledge.js'
import { localSessionRoutes } from './routes/local-session.js'
import { mcpRoutes } from './routes/mcp.js'
import { modAdminRoutes } from './routes/mod-admin.js'
import { modAskRoutes } from './routes/mod-asks.js'
import { modFrameRoutes } from './routes/mod-frames.js'
import { modLiveRoutes } from './routes/mod-live.js'
import { modOauthRoutes } from './routes/mod-oauth.js'
import { modRoutes } from './routes/mods.js'
import { notificationRoutes } from './routes/notifications.js'
import { permissionRoutes, taskPermissionRoutes } from './routes/permissions.js'
import { pluginRoutes } from './routes/plugins.js'
import { taskProcessRoutes } from './routes/processes.js'
import { prRoutes } from './routes/prs.js'
import { publicAddressRoutes } from './routes/public-addresses.js'
import { questionRoutes } from './routes/questions.js'
import { taskReachRoutes } from './routes/reach.js'
import { remoteImageRoutes } from './routes/remote-images.js'
import { requestRoutes } from './routes/requests.js'
import { resourceRoutes } from './routes/resources.js'
import { revisionRoutes } from './routes/revisions.js'
import { rootMoveRoutes } from './routes/root-moves.js'
import { runtimeRoutes } from './routes/runtimes.js'
import { sandboxRoutes } from './routes/sandbox.js'
import { searchRoutes } from './routes/search.js'
import { secretRoutes } from './routes/secrets.js'
import { sessionRoutes } from './routes/sessions.js'
import { setiCommandRoutes } from './routes/seti-commands.js'
import { setiUpgradeRoutes } from './routes/seti-upgrade.js'
import { settingsDocRoutes } from './routes/settings-doc.js'
import { publicShareHandler } from './routes/share-public.js'
import { sharedToolRoutes } from './routes/shared-tools.js'
import { shareRoutes, taskShareRoutes } from './routes/shares.js'
import { taskSourceRoutes } from './routes/sources.js'
import { sshRoutes } from './routes/ssh.js'
import { stepUpRoutes } from './routes/step-up.js'
import { storageRoutes } from './routes/storage.js'
import { systemRoutes } from './routes/system.js'
import { taskFolderRoutes } from './routes/task-folders.js'
import { taskRoutes } from './routes/tasks.js'
import { teamRoutes } from './routes/team.js'
import { terminalRoutes } from './routes/terminal.js'
import { uploadRoutes } from './routes/uploads.js'
import { usageRoutes } from './routes/usage.js'
import { userRoutes } from './routes/user.js'
import { widgetRoutes } from './routes/widget.js'
import { workspaceRoutes } from './routes/workspaces.js'
import { onTurnEnd, registerSessionMcpServers, registerTurnPreface } from './runner.js'
import { probeDirsFor, probePluginsFor, sandboxedProbeLaunch } from './runtimes/claude/probe-launch.js'
import { setProbeDirs, setProbePlugins } from './runtimes/claude/probe-plugins.js'
import { securityHeaders } from './security-headers.js'
import { logServerErrors } from './server-errors.js'
import { onSessionOpen } from './session-hooks.js'
import { registerLostBrief } from './session-lost.js'
import { watchOpenSandboxIdle } from './session-mirror.js'
import { restartPreface } from './session-restart.js'
import { setiControlPreface } from './seti-control-note.js'
import { sessionSetiServers } from './seti-tools/server.js'
import { noteSetting } from './setting-notes.js'
import { shellPreface } from './shell-context.js'
import { accessIdentitySeen } from './sign-in-notices.js'
import { slackLinkPreface } from './slack-link/read.js'
import { restartQuietOnAnswer } from './stall-watch.js'
import { clearStatusLinesWhenIdle, statusLineTurnEnded } from './status-line.js'
import { installedMods } from './store/mod-installed.js'
import { subdomainProxy } from './subdomain-proxy.js'
import { refreshOnTurnChange } from './task-blocked.js'
import { onAnyTaskEvent } from './task-events.js'
import { startToolsReach } from './tools-reach.js'
import { registerLinkPreface } from './turn-prompt.js'
import { createUiShell, shellFallback } from './ui-shell.js'
import { openWorkspace, startWorkspaceSync, workspaceTurnEnded } from './workspace/engine.js'

/** Large enough for a full context file or prompt, small enough to refuse memory floods. */
export const API_BODY_MAX = 8 * 1024 * 1024

const jsonBodyLimit = bodyLimit({
  maxSize: API_BODY_MAX,
  onError: (c) => fail(c, 413, 'Request too large', 'Request bodies are limited to 8 MB'),
})

/** Uploads stream to disk under their own cap; every other body is JSON. */
const UPLOADS_PATH = '/api/uploads'

const isUpload = (c: Context) => c.req.method === 'POST' && c.req.path === UPLOADS_PATH

const apiBodyLimit: MiddlewareHandler = async (c, next) => (isUpload(c) ? next() : jsonBodyLimit(c, next))

/** The health check and the local sign-in answer loopback requests that carry no token. */
const OPEN_PATHS = new Set(['/api/ping', '/api/local-session'])

const signInHint = () =>
  currentPublicHost() === null
    ? 'Local requests need the local token or a passkey: sign in, or send Authorization: Bearer'
    : 'Sign in to Seti with a passkey'

/** A request with no credential: the sign-in hint, or an MCP callback's same-site hop on loopback. */
const signInFirst = (c: Context) => loopbackHop(c) ?? fail(c, 401, 'Sign in', signInHint())

/**
 * Loopback or the public Host, a local token, passkey session or Access identity, and
 * same-origin JSON writes, so neither a web page nor another local process can drive the API.
 */
const localOnly: MiddlewareHandler = async (c, next) => {
  const hostname = (c.req.header('host') ?? '').replace(/:\d+$/, '')
  if (currentPublicHost() === null && !SETI_HOSTNAMES.has(hostname)) {
    return fail(c, 403, 'Forbidden', 'Unexpected Host header')
  }
  if (currentRequestSource() === null && !OPEN_PATHS.has(c.req.path) && !isOpenPath(c.req.path)) {
    return signInFirst(c)
  }
  if (deviceRefused(c)) {
    return fail(c, 403, 'Forbidden', 'A paired device reaches only its widget summary and call')
  }
  if (c.req.method !== 'GET') {
    const origin = c.req.header('origin')
    if (origin === undefined ? needsOrigin(c.req.path) : !isSameOrigin(c, origin)) {
      return fail(c, 403, 'Forbidden', 'Cross-origin request')
    }
    const type = c.req.header('content-type') ?? ''
    const expected = isUpload(c) ? 'application/octet-stream' : 'application/json'
    if (c.req.method !== 'DELETE' && !type.startsWith(expected)) {
      return fail(c, 415, 'Unsupported media type', `Send ${expected}`)
    }
  }
  await next()
  return undefined
}

/** The API paths a page may load into a frame: an HTML preview and a mod's sandboxed pages. */
const FRAMEABLE = [/^\/api\/tasks\/[^/]+\/files\/raw$/, /^\/api\/mod-frames\/[^/]+\/(?:views|viewers)\/[^/]+$/]

/** A framed page that navigates itself to Seti's API gets no JSON, only pages meant for frames. */
const framedApiGuard: MiddlewareHandler = async (c, next) => {
  const dest = c.req.header('sec-fetch-dest')
  if ((dest === 'iframe' || dest === 'frame') && !FRAMEABLE.some((pattern) => pattern.test(c.req.path))) {
    return fail(c, 403, 'Forbidden', 'Seti does not load its API into frames')
  }
  await next()
  return undefined
}

const defaultAccess = (): AccessGuardOptions => ({
  access: PUBLIC_ACCESS,
  verify: PUBLIC_ACCESS?.cloudflare ? createAccessVerifier(PUBLIC_ACCESS.cloudflare) : null,
})

export function createApp(access: AccessGuardOptions = defaultAccess(), eaSocket: string = EA_SOCKET): Hono {
  const local = access.local ?? defaultLocalAuth()
  const app = new Hono()
  const shell = createUiShell(UI_DIST)
  app.onError((e, c) =>
    e instanceof HttpError ? fail(c, e.status, e.message) : fail(c, 500, 'Server error', e.message),
  )
  app.use('*', logServerErrors)
  app.use('*', securityHeaders(access.access, knownPublicHosts))
  onProofRefused(auditRefusedProof)
  onAccessIdentity(accessIdentitySeen)
  onAccessChanged(async (taskId, line) => noteSetting(taskId, 'access', line))
  app.use('*', accessGuard({ ...access, local, surface: access.surface ?? surfaceHost }))
  app.route('/hooks', hookRoutes)
  app.use('*', subdomainProxy)
  const publicShares = publicShareHandler()
  app.all('/share', publicShares)
  app.all('/share/*', publicShares)
  app.use('/api/*', localOnly)
  app.use('/api/*', framedApiGuard)
  app.use('/api/*', apiBodyLimit)
  app.use('/api/*', compressEventStreams)
  app.use('/api/*', jsonEtag)
  app.use('/api/*', analyticsSurface)
  app.get('/api/ping', (c) => c.body(null, 204))
  app.route('/api/system/upgrade', setiUpgradeRoutes)
  app.route('/api/system', systemRoutes(shell))
  app.use('/api/tasks/:id', archivedGuard)
  app.use('/api/tasks/:id/*', archivedGuard)
  app.route('/api/access', accessRoutes)
  app.route('/api/account', accountRoutes)
  app.route('/api/analytics', analyticsRoutes)
  app.route('/api/archive', archiveRoutes)
  app.route('/api/audit', auditRoutes)
  app.route('/api/connections', connectionRoutes)
  app.route('/api/credentials', credentialRoutes)
  app.route('/api/credential-profiles', profileSummaryRoutes)
  app.route('/api/capabilities', capabilityRoutes)
  app.route('/api/channels', channelRoutes)
  app.route('/api/mcp', mcpRoutes)
  app.route('/api/mod-admin', modAdminRoutes)
  app.route('/api/mods', modRoutes)
  app.route('/api/mod-asks', modAskRoutes)
  app.route('/api/mod-frames', modFrameRoutes)
  app.route('/api/mod-live', modLiveRoutes)
  app.route('/api/mod-oauth', modOauthRoutes)
  app.route('/api/plugins', pluginRoutes)
  app.route('/api/prs', prRoutes)
  app.route('/api/resources', resourceRoutes)
  app.route('/api/storage', storageRoutes)
  app.route('/api/root-moves', rootMoveRoutes)
  app.route('/api/tasks', taskArchiveRoutes)
  app.route('/api/tasks', taskRoutes)
  app.route('/api/tasks', agentExportRoutes)
  app.route('/api/tasks', taskFolderRoutes)
  app.route('/api/tasks', taskFileRoutes)
  app.route('/api/tasks', filePinRoutes)
  app.route('/api/tasks', deskRoutes)
  app.route('/api/desks', deskListRoutes)
  app.route('/api/tasks', taskChangeRoutes)
  app.route('/api/tasks', taskProcessRoutes)
  app.route('/api/tasks', taskCompactRoutes)
  app.route('/api/tasks', taskDreamRoutes)
  app.route('/api/tasks', taskSourceRoutes)
  app.route('/api/tasks', taskReachRoutes)
  app.route('/api/dreams', dreamRoutes)
  app.route('/api/runtimes', runtimeRoutes)
  app.route('/api/trash', trashRoutes)
  app.route('/api/tasks', taskShareRoutes(access.access))
  app.route('/api/shares', shareRoutes(access.access))
  app.route('/api/public-addresses', publicAddressRoutes(access.access))
  app.route('/api/terminals', terminalRoutes)
  app.route('/api/agent-terminal', agentTerminalRoutes)
  app.route('/api/team', teamRoutes)
  app.route('/api/files', workspaceFileRoutes)
  app.route('/api/history', historyRoutes)
  app.route('/api/search', searchRoutes)
  app.route('/api/home', homeRoutes)
  app.route('/api/tasks', taskContextRoutes)
  app.route('/api/tasks', taskChannelRoutes)
  app.route('/api/tasks', taskComposerRoutes)
  app.route('/api/tasks', taskPermissionRoutes)
  app.route('/api/tasks', changeRequestRoutes)
  app.route('/api/tasks', setiCommandRoutes)
  app.route('/api/commands', commandRoutes)
  app.route('/api/compact', compactRoutes)
  app.route('/api/context', contextRoutes)
  app.route('/api/knowledge', knowledgeRoutes)
  app.route('/api/questions', questionRoutes)
  app.route('/api/requests', requestRoutes)
  app.route('/api/remote-images', remoteImageRoutes)
  app.route('/api/ea', eaStateRoutes)
  app.route('/api/ea', eaUsageRoutes)
  app.route('/api/ea', eaChannelRoutes)
  app.route('/api/ea', eaContextPackRoutes)
  app.route('/api/ea', eaContextRoutes)
  app.route('/api/ea', eaInboxRoutes)
  app.route('/api/ea', eaReplyRoutes)
  app.route('/api/ea', eaRelayRoutes)
  app.route('/api/ea', eaProviderRoutes(eaSocket))
  app.route('/api/ea', eaRoutes(eaSocket))
  app.route('/api/local-session', localSessionRoutes(local))
  app.route('/api/auth/step-up', stepUpRoutes)
  app.route('/api/auth', authRoutes(access.access))
  app.route('/api/devices/call', deviceCallRoutes(eaSocket))
  app.route('/api/devices', deviceRoutes(access.access))
  app.route('/api/widget', widgetRoutes)
  app.route('/api/sandbox', sandboxRoutes)
  app.route('/api/secrets', secretRoutes)
  app.route('/api/sessions', sessionRoutes)
  app.route('/api/sessions', agentImportRoutes)
  app.route('/api/settings-doc', settingsDocRoutes)
  app.route('/api/shared-tools', sharedToolRoutes)
  app.route('/api/ssh', sshRoutes)
  app.route('/api/revisions', revisionRoutes)
  app.route('/api/uploads', uploadRoutes)
  app.route('/api/usage', usageRoutes)
  app.route('/api/user', userRoutes)
  app.route('/api/workspaces', workspaceRoutes)
  app.route('/api/workspaces', workspaceDreamRoutes)
  app.route('/api/notifications', notificationRoutes)
  app.route('/api/attention', attentionRoutes)
  app.route('/api/permissions', permissionRoutes)
  registerAgentContext()
  setProbePlugins(probePluginsFor)
  setProbeDirs(probeDirsFor)
  setProbeLauncher(sandboxedProbeLaunch)
  setAfterProbe(forgetGoneServersLater)
  connectModLogic({ ops: logicOps(installedMods.manifest), host: modLogicHost })
  startModTaskEvents()
  startAnalytics()
  registerSessionMcpServers(sessionSetiServers)
  onSessionOpen(openWorkspace)
  startWorkspaceSync()
  registerTurnPreface(shellPreface)
  registerTurnPreface(inputPreface)
  registerTurnPreface(stoppedPreface)
  registerTurnPreface(restartPreface)
  registerTurnPreface(continuedPreface)
  registerLostBrief(handoverBrief)
  registerTurnPreface(setiControlPreface)
  registerTurnPreface(dreamPreface)
  registerTurnPreface(quotaPreface)
  registerTurnPreface(rootMovePreface)
  registerLinkPreface(slackLinkPreface)
  startToolsReach()
  onTurnEnd(watchTurnEnd)
  onTurnEnd(checkMovedTurn)
  onTurnEnd(wakeAfterTurn)
  wakeWhenUnblocked()
  onTurnEnd(discoverAfterTurn)
  onTurnEnd(workspaceTurnEnded)
  onTurnEnd(watchDroppedPrompts)
  onTurnEnd(notifyTurnEnd)
  onTurnEnd(remindWhenAsking)
  briefOnReturn()
  onAnyTaskEvent(notifyStatusEvent)
  onAnyTaskEvent(watchBlocked)
  onTurnEnd(statusLineTurnEnded)
  refreshOnTurnChange()
  watchQuestionLifecycle()
  settleLeftoversOnTurnStart()
  onTurnEnd(noteTurnFinished)
  watchOpenSandboxIdle((taskId) => {
    inBackground('open sandbox end', async () => endStaleOpenSandbox(taskId))
  })
  watchPermissionTimeouts()
  watchAway()
  restartQuietOnAnswer()
  clearStatusLinesWhenIdle()
  onTurnEnd(deliverAgentWaits)
  cancelWaitsOnArchive()
  recordMemoryEvents()
  app.all('/api/*', (c) => fail(c, 404, 'Not found'))

  app.get(ASSET_LINKS_PATH, async (c) => c.json(await assetLinks()))
  app.get(PAIR_PAGE_PATH, (c) => c.html(PAIR_PAGE))
  app.post(SHARE_TARGET_PATH, (c) => c.redirect(`/${SHARE_HASH}`, 303))
  app.get('/agent/:id', (c) => c.redirect(`/#agents/${encodeURIComponent(c.req.param('id'))}`))
  app.use('/*', cacheHeaders)
  app.use('/*', serveStatic({ root: path.relative(process.cwd(), UI_DIST) }))
  app.get('/*', shellFallback(shell))
  return app
}
