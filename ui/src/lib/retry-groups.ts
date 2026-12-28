import { classifyFailure, rowEvents, type WireRow } from '@seti/shared'
import type { TranscriptView } from './tool-groups'

interface RetryGroup {
  type: 'retries'
  rows: WireRow[]
  count: number
  last: string
}
type View = TranscriptView | RetryGroup

/** Require an actual failed result. Never infer a failure from the agent's prose. */
function knownFailure(row: WireRow) {
  const events = rowEvents(row)
  const end = events[0]
  if (
    events.length !== 1 ||
    end?.type !== 'turn.ended' ||
    end.thread !== '' ||
    end.status !== 'error' ||
    end.cause === 'background'
  ) {
    return null
  }
  const raw = (end.error ?? end.result).trim()
  if (raw === '' || raw.length > 1500) {
    return null
  }
  const failure = classifyFailure(raw)
  return failure.kind === 'unknown' ? null : raw
}

function repeatedRow(row: WireRow, error: string, hiddenInits: ReadonlySet<number>) {
  const events = rowEvents(row)
  return (
    events.length > 0 &&
    events.every((event) => {
      if (event.thread !== '') {
        return false
      }
      if (event.type === 'session.started') {
        return hiddenInits.has(row.id)
      }
      if (event.type === 'notice') {
        return event.code === 'api_retry'
      }
      return event.type === 'message' && event.role === 'agent' && event.text.trim() === error
    })
  )
}

function plainRetry({ retry, queued, inputs, interrupted }: Extract<WireRow, { kind: 'prompt' }>['payload']) {
  return retry === true && queued === undefined && (inputs ?? 0) === 0 && interrupted !== true
}

function retryAt(
  views: readonly TranscriptView[],
  start: number,
  error: string,
  { hiddenInits, barrier }: { hiddenInits: ReadonlySet<number>; barrier: (id: number) => boolean },
) {
  const first = views[start]
  if (first?.type !== 'row' || first.row.kind !== 'prompt' || barrier(first.row.id)) {
    return null
  }
  if (!plainRetry(first.row.payload)) {
    return null
  }
  const rows: WireRow[] = [first.row]
  for (let i = start + 1; i < views.length; i++) {
    const view = views[i]
    if (view?.type !== 'row') {
      break
    }
    const { row } = view
    if (barrier(row.id)) {
      break
    }
    rows.push(row)
    if (knownFailure(row) === error) {
      return { rows, last: row.created_at }
    }
    if (!repeatedRow(row, error, hiddenInits)) {
      break
    }
  }
  return null
}

/** Preserve every original row, including cost and timing, in an expandable retry history. */
export function groupRetries(
  views: readonly TranscriptView[],
  hiddenInits: ReadonlySet<number>,
  barrier: (id: number) => boolean = () => false,
): View[] {
  const output: View[] = []
  for (let i = 0; i < views.length; i++) {
    const view = views[i]
    if (!view) {
      continue
    }
    output.push(view)
    if (view.type !== 'row') {
      continue
    }
    const error = knownFailure(view.row)
    if (error === null) {
      continue
    }
    const group: RetryGroup = { type: 'retries', rows: [], count: 0, last: view.row.created_at }
    let attempt = retryAt(views, i + 1, error, { hiddenInits, barrier })
    while (attempt !== null) {
      group.rows.push(...attempt.rows)
      group.count++
      group.last = attempt.last
      i += attempt.rows.length
      attempt = retryAt(views, i + 1, error, { hiddenInits, barrier })
    }
    if (group.count > 0) {
      output.push(group)
    }
  }
  return output
}
