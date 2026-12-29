import fs from 'node:fs'
import os from 'node:os'
import { serve, type WebSocketServerLike } from '@hono/node-server'
import { UPLOAD_REQUEST_MS } from '@seti/shared'
import { WebSocketServer } from 'ws'
import { refreshAccountLimits } from './account-limits-read.js'
import { warmAccount } from './account.js'
import { createApp } from './app.js'
import { startAutoArchive } from './archive.js'
import { rearmAskingReminders } from './asking-reminder.js'
import { audit } from './audit.js'
import { resumeAway } from './away.js'
import { inBackground } from './background.js'
import { startBackups } from './backup-schedule.js'
import { resumeBypass } from './bypass.js'
import { capabilityCache } from './capabilities.js'
import { recoverApplyingChanges } from './change-request-recovery.js'
import { startRequestExpiry } from './change-requests.js'
import { stopChannelRuns } from './channels/drain.js'
import { warmFilters } from './channels/filter-actions.js'
import { startRouteRetries } from './channels/router.js'
import { startLoginKeeper } from './claude-logins.js'
import { startCodexKeeper } from './codex-install.js'
import { startTempHomeSweep } from './codex-temp-homes.js'
import {
  BACKUP,
  BACKUP_DIR,
  DATABASE_URL,
  HOST,
  NODE_SPLIT,
  PLANNER_MODULE,
  SDK_MODULE,
  PORT,
  PUBLIC_ACCESS,
  SETI_HOME,
  TASK_RETENTION_DAYS,
} from './config.js'
import { openDatabase, sql, tasks } from './db.js'
import { settleDefaultModels } from './default-models.js'
import { startDiskFloorWatch } from './disk-floor-start.js'
import { startDiskWatch } from './disk-watch.js'
import { collectDockerSlices } from './docker-switch.js'
import { cutDreamsAtStart } from './dreams/start.js'
import { startDreamTicker } from './dreams/ticker.js'
import { startTrashSweep } from './dreams/trash.js'
import { followLiveContext } from './ea-context.js'
import { startInboxSweeper } from './ea-deliver.js'
import { startEaIndex } from './ea-index-pass.js'
import { watchInterrupted } from './ea-turn-watch.js'
import { errorText } from './error-text.js'
import { startGeminiKeeper } from './gemini-install.js'
import { importAgentTokenFile } from './github-token.js'
import { startHeapWatch } from './heap-watch.js'
import { wakeWaiting } from './inputs.js'
import { startKnowledgeSweep } from './knowledge.js'
import { runLaunchCanary } from './launch-canary.js'
import { continueNow, startLimitWaker } from './limit-waker.js'
import { defaultLocalAuth, readLocalTokens } from './local-auth.js'
import { startLoopWatch } from './loop-watch.js'
import { resumeAfterRestart } from './lost-work.js'
import { startMcpLoginKeeper } from './mcp-login-keeper.js'
import { startMemoryFloor } from './memory-floor.js'
import { modHost } from './mods/bundled.js'
import { watchDevMods } from './mods/dev.js'
import { sweepOauthSignIns } from './mods/oauth-flow.js'
import { startModUpdates } from './mods/updates.js'
import { connectNode } from './node-split.js'
import { notifyInterrupted } from './notifications.js'
import { finishLeftRemovals } from './orphan-removal.js'
import { resumePermissionTimeouts } from './permission-timeout.js'
import { enforcePrivateHome } from './permissions.js'
import { loadPlannerModule } from './planner.js'
import { retireBundledPlugins } from './plugins.js'
import { pollerScheduler } from './pollers/service.js'
import { prDiscovery } from './pr-discovery.js'
import { prInputs } from './pr-inputs.js'
import { skipReportNetwork } from './process-report.js'
import { warmOpenPrs } from './prs.js'
import { preparePush } from './push-send.js'
import { noteToldAtStart } from './question-pushes.js'
import { cache } from './redis.js'
import { reminderTicker } from './reminders/service.js'
import { resourceSampler } from './resources.js'
import { cutRunningTurns } from './restart-cut.js'
import { markRestartCut } from './restart-resume.js'
import { keepLeftoverRequests } from './restart-waits.js'
import { startArchiveLifecycle, startTaskRetention } from './retention.js'
import { recoverAtStart } from './root-move-recover.js'
import { TERMINAL_FRAME_MAX } from './routes/terminal.js'
import { startRuntimeWatch } from './runtime-watch.js'
import { loadSdkModule } from './runtimes/registry.js'
import { storeBox } from './secrets.js'
import { startSessionSweep } from './session-sweep.js'
import { signInHint } from './seti-auth.js'
import { shareFollower } from './share-follower.js'
import { syncSharedTools } from './shared-tools.js'
import { endOldTokenSessions } from './sign-in-notices.js'
import { killSshAgents } from './ssh-agent.js'
import { killSshMasters } from './ssh-masters.js'
import { stopLeftoverScopes } from './stale-scopes.js'
import { watchSilentSessions } from './stall-watch.js'
import { startStorageSchedule } from './storage-schedule.js'
import { auditEvents } from './store/audit.js'
import { channelStore } from './store/channels.js'
import { fillEventColumns } from './store/event-columns.js'
import { rescrubStoredRows } from './store/rescrub.js'
import { backfillMessageSearch } from './store/search.js'
import { relayTaskEvents } from './task-events.js'
import { flushReached } from './task-proxy.js'
import { relayTeamEvents } from './team-events.js'
import { takeUpHandOvers } from './team-handover.js'
import { stopTerminals } from './terminal.js'
import { startThreadRouting } from './threads/route.js'
import { watchUpgrade } from './upgrade/seti-upgrade.js'
import { startToolUsage } from './usage/backfill.js'

const CAPABILITY_REFRESH_MS = 15 * 60 * 1000
const ACCOUNT_REFRESH_MS = 5 * 60 * 1000

function refreshCapabilities(): void {
  capabilityCache.refresh(os.homedir()).catch((e: unknown) => {
    process.stderr.write(`capability probe failed: ${errorText(e)}\n`)
  })
}

/** A result younger than this, from any process or an earlier run, stands in for a new probe. */
const FRESH_SLACK_MS = 60_000
const PROBE_CLAIM_MS = 60_000

/** Each interval one process probes; the others, and a restart, take its result from Redis. */
async function probeOnce(key: string, warm: () => Promise<boolean>, probe: () => void): Promise<void> {
  if (!(await warm()) && (await cache.claim(key, PROBE_CLAIM_MS))) {
    probe()
  }
}

const capabilities = async () =>
  probeOnce(
    'probe:capabilities',
    async () => capabilityCache.warm(os.homedir(), CAPABILITY_REFRESH_MS - FRESH_SLACK_MS),
    refreshCapabilities,
  )
/** Probes the directories of agents that are not archived, so their first "/" answers at once. */
async function warmTaskDirs(): Promise<void> {
  const cwds = new Set((await tasks.list()).map((task) => task.cwd))
  capabilityCache.startWarming([...cwds].filter((cwd) => fs.existsSync(cwd)))
}

const account = async () =>
  probeOnce('probe:account', async () => warmAccount(ACCOUNT_REFRESH_MS - FRESH_SLACK_MS), refreshAccountLimits)

/** Checks the credentials before anything else, so a missing key stops Seti with its reason. */
function checkCredentials(): void {
  storeBox()
  const tokens = readLocalTokens()
  if (tokens.user === null || tokens.ea === null) {
    const missing = [tokens.user === null ? 'local-token-user' : '', tokens.ea === null ? 'local-token-ea' : '']
    process.stderr.write(
      `key files: no usable ${missing.filter((name) => name !== '').join(' or ')}; ` +
        'local callers without one are refused\n',
    )
  }
}

/** Moves secrets older versions kept in the clear into the store. */
async function sealLegacySecrets(): Promise<void> {
  const sealed = await channelStore.sealLegacySecrets()
  if (sealed > 0) {
    process.stderr.write(`secrets: sealed ${String(sealed)} webhook secrets stored in the clear\n`)
  }
  await importAgentTokenFile()
}

/** Indexes transcripts written before search existed, without holding up startup. */
function indexOlderMessages(): void {
  backfillMessageSearch()
    .then((batches) => {
      if (batches > 0) {
        process.stdout.write(`search: indexed older messages in ${String(batches)} batches\n`)
      }
    })
    .catch((e: unknown) => {
      process.stderr.write(`search: indexing older messages failed: ${errorText(e)}\n`)
    })
}

/** Redacts session material older versions stored, without holding up startup; logs counts only. */
function rescrubOlderRows(): void {
  rescrubStoredRows()
    .then((counts) => {
      for (const { target, checked, changed } of counts ?? []) {
        process.stdout.write(`scrub: re-scrubbed ${target}, ${String(changed)} of ${String(checked)} rows changed\n`)
      }
    })
    .catch((e: unknown) => {
      process.stderr.write(`scrub: re-scrubbing stored rows failed: ${errorText(e)}\n`)
    })
}

/** Fills the event columns of transcript rows stored before them, without holding up startup. */
function fillOlderRows(): void {
  const started = performance.now()
  const minutes = () => ((performance.now() - started) / 60_000).toFixed(1)
  const onProgress = (rows: number) => {
    process.stdout.write(`events: filling older messages, ${String(rows)} so far after ${minutes()} min\n`)
  }
  fillEventColumns(sql, { onProgress })
    .then((rows) => {
      if (rows > 0) {
        process.stdout.write(`events: filled the event columns of ${String(rows)} older messages in ${minutes()} min\n`)
      }
    })
    .catch((e: unknown) => {
      process.stderr.write(`events: filling older messages failed: ${errorText(e)}\n`)
    })
}

/** Records and ends the running turns, for the next start to resume; a failure only logs. */
async function cutTurns(): Promise<void> {
  try {
    await cutRunningTurns()
  } catch (e) {
    process.stderr.write(`stop: could not record the running turns: ${errorText(e)}\n`)
  }
}

/**
 * Lets poller and reminder runs finish or stops them, and records and ends the running turns
 * meanwhile; the signal then ends the process.
 */
function stopOn(signal: 'SIGTERM' | 'SIGINT'): void {
  process.once(signal, () => {
    stopTerminals()
    const turns = NODE_SPLIT ? Promise.resolve() : cutTurns()
    void Promise.all([stopChannelRuns(), turns, flushReached()]).finally(() => {
      killSshAgents()
      killSshMasters()
      process.kill(process.pid, signal)
    })
  })
}

skipReportNetwork()
checkCredentials()
stopOn('SIGTERM')
stopOn('SIGINT')
enforcePrivateHome(SETI_HOME, BACKUP_DIR)
await openDatabase()
indexOlderMessages()
rescrubOlderRows()
fillOlderRows()
await sealLegacySecrets()
relayTaskEvents()
relayTeamEvents()
await auditEvents.sealPending()
await endOldTokenSessions(defaultLocalAuth().sessionKey)
await stopLeftoverScopes()
inBackground('docker slices', collectDockerSlices)
await noteToldAtStart()
if (!NODE_SPLIT) {
  await keepLeftoverRequests()
}
await resumeBypass()
inBackground('change requests', recoverApplyingChanges)
startRequestExpiry()
startSessionSweep()
startKnowledgeSweep()
startLimitWaker()
const startedAt = Date.now()
// A separate node keeps its turns across this restart and reports any it lost as it connects.
const interrupted = NODE_SPLIT ? { notify: [], resume: [] } : await markRestartCut()
await cutDreamsAtStart()
await retireBundledPlugins()
await settleDefaultModels()
await syncSharedTools()
audit.startRetention()
startToolUsage()
await pollerScheduler.start()
reminderTicker.start()
prInputs.start()
warmOpenPrs()
prDiscovery.start()
startBackups(DATABASE_URL, BACKUP)
startTaskRetention(TASK_RETENTION_DAYS)
startAutoArchive()
startArchiveLifecycle()
startStorageSchedule()
inBackground('left removals', async () => finishLeftRemovals().finally(startTempHomeSweep))
inBackground('root moves', recoverAtStart)
startDiskWatch()
watchUpgrade()
startDiskFloorWatch()
startMemoryFloor(() => {
  continueNow()
})
startHeapWatch()
startLoopWatch()
shareFollower.start()
startDreamTicker()
startTrashSweep()
startCodexKeeper()
startGeminiKeeper()
startRuntimeWatch()
startMcpLoginKeeper()
startLoginKeeper()
resourceSampler.start()
startInboxSweeper()
startRouteRetries()
startThreadRouting()
warmFilters()
watchSilentSessions()
followLiveContext()
await preparePush()
await modHost.start()
await sweepOauthSignIns()
await watchDevMods()
startModUpdates()
notifyInterrupted(interrupted.notify)
watchInterrupted(interrupted.notify)
await rearmAskingReminders()
await startEaIndex()
if (PLANNER_MODULE !== '') {
  await loadPlannerModule(PLANNER_MODULE)
}
if (SDK_MODULE !== '') {
  await loadSdkModule(SDK_MODULE)
}
if (NODE_SPLIT) {
  await connectNode()
}

// The adapter is built for ws, but types its server narrower than ws's overloaded one.
const sockets = new WebSocketServer({
  noServer: true,
  maxPayload: TERMINAL_FRAME_MAX,
}) as unknown as WebSocketServerLike

const listen = {
  fetch: createApp().fetch,
  hostname: HOST,
  port: PORT,
  websocket: { server: sockets },
  serverOptions: { requestTimeout: UPLOAD_REQUEST_MS },
}

serve(listen, (info) => {
  process.stdout.write(`seti listening on http://${info.address}:${String(info.port)}\n`)
  void signInHint(PUBLIC_ACCESS)
  inBackground('resume', async () => {
    const resuming = interrupted.resume.map((each) => each.taskId)
    await takeUpHandOvers(resuming).catch((e: unknown) => {
      process.stderr.write(`team: could not take up open deliveries: ${errorText(e)}\n`)
    })
    void wakeWaiting(resuming)
    if (!NODE_SPLIT) {
      await resumeAfterRestart(interrupted.resume, startedAt)
    }
  })
  inBackground('permission timeouts', resumePermissionTimeouts)
  inBackground('away', resumeAway)
  inBackground('launch canary', async () => runLaunchCanary('start'))
  void audit.record({
    actor: 'system',
    kind: 'system.started',
    subject_type: 'system',
    summary: `Seti started on ${info.address}:${String(info.port)}`,
    detail: { pid: process.pid, node: process.version },
  })
  void capabilities()
  setInterval(() => void capabilities(), CAPABILITY_REFRESH_MS)
  void warmTaskDirs()
  void account()
  setInterval(() => void account(), ACCOUNT_REFRESH_MS)
})
