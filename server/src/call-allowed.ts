/** How long a yes to one call waits for the next layer that would ask about the same call. */
const KEEP_MS = 10 * 60_000

/** Calls the user allowed in a hook's request, by task and call id, with the input they allowed. */
const allowed = new Map<string, { input: string; at: number }>()

const keyOf = (taskId: string, callId: string) => `${taskId}\n${callId}`

function prune(now: number): void {
  for (const [key, entry] of allowed) {
    if (now - entry.at > KEEP_MS) {
      allowed.delete(key)
    }
  }
}

/** Notes that the user allowed this call with this input, so a later layer does not ask again. */
export function noteAllowedCall(taskId: string, callId: string | undefined, input: unknown): void {
  const now = Date.now()
  prune(now)
  if (callId !== undefined && callId !== '') {
    allowed.set(keyOf(taskId, callId), { input: JSON.stringify(input), at: now })
  }
}

/** Whether the user already allowed this call with exactly this input; the yes is used up. */
export function takeAllowedCall(taskId: string, callId: string | undefined, input: unknown): boolean {
  if (callId === undefined || callId === '') {
    return false
  }
  const key = keyOf(taskId, callId)
  const entry = allowed.get(key)
  allowed.delete(key)
  return entry !== undefined && Date.now() - entry.at <= KEEP_MS && entry.input === JSON.stringify(input)
}
