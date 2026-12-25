import { createHash } from 'node:crypto'

/** How long an answer given after a restart waits for the agent to make the call again. */
const GRANT_MS = 15 * 60 * 1000

/** When each one-time grant runs out, by task and call hash. */
const grants = new Map<string, number>()

/** The deepest nesting `canonical` follows; deeper input is hashed whole instead. */
const MAX_DEPTH = 256

const nests = (value: unknown): value is object => typeof value === 'object' && value !== null

/** Whether the value nests arrays or objects more than `limit` deep, checked without recursion. */
export function nestedPast(value: unknown, limit: number): boolean {
  if (!nests(value)) {
    return false
  }
  const stack: { value: object; depth: number }[] = [{ value, depth: 0 }]
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    if (next.depth >= limit) {
      return true
    }
    for (const inner of Object.values(next.value)) {
      if (nests(inner)) {
        stack.push({ value: inner, depth: next.depth + 1 })
      }
    }
  }
  return false
}

/** The value as JSON with every object's keys in order, so equal calls read the same. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical)
  }
  if (nests(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, inner]) => [key, canonical(inner)]),
    )
  }
  return value
}

/** What a too deeply nested input hashes as: its JSON as sent, or a marker when even that fails. */
function deepForm(input: Record<string, unknown>): unknown {
  try {
    return { deep: JSON.stringify(input) }
  } catch {
    return { deep: null, keys: Object.keys(input).length }
  }
}

/**
 * A hash of the exact call: the tool and its whole input. It names the call, never shows it, and
 * never throws: input nested past MAX_DEPTH is hashed as sent, without sorting its keys.
 */
export const callHash = (tool: string, input: Record<string, unknown>): string =>
  createHash('sha256')
    .update(JSON.stringify([tool, nestedPast(input, MAX_DEPTH) ? deepForm(input) : canonical(input)]))
    .digest('hex')

const keyOf = (taskId: string, hash: string) => `${taskId}:${hash}`

/** Lets the agent make the one call the user allowed after a restart, once, without asking again. */
export function grantOnce(taskId: string, hash: string, at = Date.now()): void {
  grants.set(keyOf(taskId, hash), at + GRANT_MS)
}

/** Uses up the grant for the call; false when the user allowed no such call or it ran out. */
export function takeGrant(taskId: string, hash: string, at = Date.now()): boolean {
  const key = keyOf(taskId, hash)
  const until = grants.get(key)
  grants.delete(key)
  return until !== undefined && at <= until
}
