import type { FrictionFields, FrictionKind } from '@seti/shared'
import type { AwayDenial } from '../store/friction.js'
import type { FrictionRecord } from './records.js'
import { FRICTION } from './thresholds.js'

/** One occurrence of a signature: what, when, the record that shows it and what it cost. */
export interface Occurrence {
  kind: FrictionKind
  tool: string | null
  fields: FrictionFields
  at: string
  ref: number
  count: number
  calls: number
  seconds: number
}

export type Request = Extract<FrictionRecord, { type: 'request' }>

export const secondsBetween = (from: string, to: string) =>
  Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000))

export const prefixed = (prefix: string | null): FrictionFields => (prefix === null ? {} : { prefix })

export const withoutExit = (fields: FrictionFields): FrictionFields =>
  Object.fromEntries(Object.entries(fields).filter(([key]) => key !== 'exit'))

/** Whether Away denied this exact call: its ask key, inside the Away that denied it. */
export const deniedWhileAway = (away: readonly AwayDenial[], call: Pick<Request, 'at'> & { askKey: string }) =>
  away.some((one) => one.ask_key === call.askKey && one.since <= call.at && (one.until === null || call.at < one.until))

/**
 * The calls a request turned down, timed out on or dropped, or a policy denied, whichever row
 * comes first in the transcript: none of them failed by itself.
 */
export function refusedCalls(records: readonly FrictionRecord[]): Set<string> {
  const refused = new Set<string>()
  for (const record of records) {
    if (
      record.type === 'policy' ||
      (record.type === 'request' && record.callId !== null && record.outcome !== 'approved')
    ) {
      refused.add(record.callId ?? '')
    }
  }
  return refused
}

function afterTimeout(
  request: Request,
  later: readonly Request[],
  turnEnds: readonly string[],
): 'asked_again' | 'turn_ended' | 'carried_on' {
  const decided = request.decidedAt ?? request.at
  const again = later.find(
    (next) =>
      next.tool === request.tool &&
      next.prefix === request.prefix &&
      next.at >= decided &&
      secondsBetween(decided, next.at) <= FRICTION.askAgainMinutes * 60,
  )
  if (again !== undefined) {
    return 'asked_again'
  }
  const ended = turnEnds.find((at) => at >= decided)
  return ended !== undefined && secondsBetween(decided, ended) <= FRICTION.timeoutEndSeconds
    ? 'turn_ended'
    : 'carried_on'
}

/** Each decided request with its outcome and wait, and what followed a timeout. */
export function permissionOccurrences(requests: readonly Request[], turnEnds: readonly string[]): Occurrence[] {
  return requests.flatMap((request, index) => {
    if (request.outcome === null) {
      return []
    }
    const seconds = request.decidedAt === null ? 0 : secondsBetween(request.at, request.decidedAt)
    const then =
      request.outcome === 'timed_out' ? { then: afterTimeout(request, requests.slice(index + 1), turnEnds) } : {}
    return [
      {
        kind: 'permission' as const,
        tool: request.tool,
        fields: { ...prefixed(request.prefix), outcome: request.outcome, ...then },
        at: request.at,
        ref: request.ref,
        count: 1,
        calls: 0,
        seconds,
      },
    ]
  })
}
