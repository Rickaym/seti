import { currentRequestSource } from '../access.js'
import { audit } from '../audit.js'
import { inBackground, onShutdown } from '../background.js'

const WINDOW_MS = 60_000
/** Callers and mods counted at once; past it the oldest window closes early, its count written. */
const MAX_WINDOWS = 500

interface Window {
  caller: string
  modId: string
  hash: string
  action: 'apply' | 'skip'
  /** Refusals since the window's audit row, not yet written. */
  since: number
  timer: NodeJS.Timeout
}

const windows = new Map<string, Window>()

/** One key per agent, mod, device or session id; `ea`, `local` and `public` each share one. */
function callerKey(): string {
  const source = currentRequestSource()
  switch (source?.via) {
    case 'agent':
      return `agent:${source.taskId}`
    case 'mod':
      return `mod:${source.modId}`
    case 'device':
      return `device:${source.deviceId}`
    case 'session':
      return `session:${source.sessionId}`
    case 'ea':
    case 'local':
    case 'public':
      return source.via
    case undefined:
      return 'none'
  }
}

/** Writes the refusals a window counted after its first row, as Seti, naming the caller. */
async function close(key: string): Promise<void> {
  const window = windows.get(key)
  if (window === undefined) {
    return
  }
  windows.delete(key)
  clearTimeout(window.timer)
  if (window.since === 0) {
    return
  }
  await audit.record({
    actor: 'system',
    kind: 'mod.update_refused',
    subject_type: 'mod',
    subject_id: window.modId,
    summary: `Refused ${String(window.since)} more requests from ${window.caller} to change an update of the ${window.modId} mod`,
    detail: {
      mod: window.modId,
      hash: window.hash,
      action: window.action,
      caller: window.caller,
      attempts: window.since,
    },
  })
}

const closeLater = (key: string) =>
  setTimeout(() => {
    inBackground('mod update refusals', async () => close(key))
  }, WINDOW_MS).unref()

onShutdown(async () => {
  for (const key of [...windows.keys()]) {
    await close(key)
  }
})

/**
 * Audits a refused request to apply or skip an update of an installed mod: the first in a minute
 * from a caller gets its own row, later ones are counted and written when the minute ends.
 */
export async function auditUpdateRefusal(modId: string, hash: string, action: 'apply' | 'skip'): Promise<void> {
  const caller = callerKey()
  const key = `${caller}|${modId}`
  const open = windows.get(key)
  if (open !== undefined) {
    open.since += 1
    open.hash = hash
    open.action = action
    return
  }
  const oldest = windows.keys().next()
  if (windows.size >= MAX_WINDOWS && oldest.done !== true) {
    await close(oldest.value)
  }
  windows.set(key, { caller, modId, hash, action, since: 0, timer: closeLater(key) })
  await audit.record({
    actor: 'user',
    kind: 'mod.update_refused',
    subject_type: 'mod',
    subject_id: modId,
    summary: `Refused a request to ${action} an update of the ${modId} mod: only the user does that`,
    detail: { mod: modId, hash, action, attempts: 1 },
  })
}
