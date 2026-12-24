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

/** Calls the user allowed in a request of Seti's, by task and call id, with when. */
const userAllowed = new Map<string, number>()

/** Notes that the user allowed this call in a request, so its server's confirmation can say yes. */
export function noteUserAllowed(taskId: string, callId: string | null): void {
  const now = Date.now()
  for (const [key, at] of userAllowed) {
    if (now - at > KEEP_MS) {
      userAllowed.delete(key)
    }
  }
  if (callId !== null && callId !== '') {
    userAllowed.set(keyOf(taskId, callId), now)
  }
}

/** Whether the user allowed this call in a request; the yes answers one confirmation only. */
export function takeUserAllowed(taskId: string, callId: string): boolean {
  const key = keyOf(taskId, callId)
  const at = userAllowed.get(key)
  userAllowed.delete(key)
  return at !== undefined && Date.now() - at <= KEEP_MS
}

/** Calls an Allow rule the user keeps in Seti let run, by task and call id, with that rule. */
const ruleAllowed = new Map<string, { rule: string; at: number }>()

/** Notes the user's Allow rule that lets this call run, so its server's confirmation can say yes. */
export function noteRuleAllowed(taskId: string, callId: string, rule: string): void {
  const now = Date.now()
  for (const [key, entry] of ruleAllowed) {
    if (now - entry.at > KEEP_MS) {
      ruleAllowed.delete(key)
    }
  }
  if (callId !== '') {
    ruleAllowed.set(keyOf(taskId, callId), { rule, at: now })
  }
}

/** Forgets the rule noted for a call the runtime asks about after all, as no rule of its ran it. */
export function dropRuleAllowed(taskId: string, callId: string): void {
  ruleAllowed.delete(keyOf(taskId, callId))
}

/** The user's Allow rule that let this call run, or null; it answers one confirmation only. */
export function takeRuleAllowed(taskId: string, callId: string): string | null {
  const key = keyOf(taskId, callId)
  const entry = ruleAllowed.get(key)
  ruleAllowed.delete(key)
  return entry !== undefined && Date.now() - entry.at <= KEEP_MS ? entry.rule : null
}
