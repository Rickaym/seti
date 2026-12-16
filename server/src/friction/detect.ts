import type { FrictionFields, FrictionKind } from '@seti/shared'
import { changedKeys, type CallShape } from './fields.js'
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

type Of<T extends FrictionRecord['type']> = Extract<FrictionRecord, { type: T }>

/** Where an occurrence shows: its time and transcript row. */
interface Where {
  at: string
  ref: number
}

type Cost = Partial<Pick<Occurrence, 'count' | 'calls' | 'seconds'>>

interface OpenCall {
  tool: string
  shell: boolean
  shape: CallShape
  prefix: string | null
  thread: string
}

interface Failure {
  shape: CallShape
  fields: FrictionFields
  at: string
  ref: number
  /** Edits the thread had made when it failed, so a repeat after an edit is not the same failure. */
  edits: number
}

interface Repeat {
  tool: string
  count: number
  ref: number
  at: string
}

interface Reading {
  reads: number
  edited: boolean
  ref: number
  at: string
}

const secondsBetween = (from: string, to: string) => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000))

const READS = new Set(['read', 'search'])

/**
 * Finds friction in one agent's records, oldest first, with no model: each detector reads only
 * tool names, argument hashes, command words and structured error fields.
 */
class FrictionDetector {
  readonly found: Occurrence[] = []
  private readonly calls = new Map<string, OpenCall>()
  private readonly failed = new Map<string, Failure>()
  private readonly repeats = new Map<string, Repeat>()
  private readonly reading = new Map<string, Reading>()
  private readonly edits = new Map<string, number>()
  private readonly denied = new Set<string>()
  private readonly turnEnds: string[] = []
  private readonly requests: Of<'request'>[] = []
  private lastOwner: { hash: string; at: string } | null = null

  private add(kind: FrictionKind, tool: string | null, fields: FrictionFields, where: Where & Cost): void {
    const { at, ref, count = 1, calls = 0, seconds = 0 } = where
    this.found.push({ kind, tool, fields, at, ref, count, calls, seconds })
  }

  read(record: FrictionRecord): void {
    switch (record.type) {
      case 'call':
        this.call(record)
        break
      case 'end':
        this.end(record)
        break
      case 'policy':
        this.policy(record)
        break
      case 'turn_end':
        this.turnEnd(record)
        break
      case 'prompt':
        this.prompt(record)
        break
      case 'host':
        this.add(
          'refusal',
          null,
          { refusal: 'host', host: record.host, ...(record.port === undefined ? {} : { port: record.port }) },
          { ...record, count: record.count },
        )
        break
      case 'resumed':
        this.add('restart', null, {}, record)
        break
      case 'request':
        this.requests.push(record)
        break
      case 'audit':
        this.audit(record)
        break
    }
  }

  private call(record: Of<'call'>): void {
    this.calls.set(record.callId, {
      tool: record.tool,
      shell: record.kind === 'shell',
      shape: record.shape,
      prefix: record.prefix,
      thread: record.thread,
    })
    if (!record.polling) {
      const key = `${record.thread}\u0000${record.tool}\u0000${record.shape.hash}`
      const seen = this.repeats.get(key)
      this.repeats.set(key, {
        tool: record.tool,
        count: (seen?.count ?? 0) + 1,
        ref: seen?.ref ?? record.ref,
        at: seen?.at ?? record.at,
      })
    }
    this.readOrEdit(record)
  }

  private readOrEdit(record: Of<'call'>): void {
    if (record.kind === 'edit') {
      this.edits.set(record.thread, (this.edits.get(record.thread) ?? 0) + 1)
    }
    const state = this.reading.get(record.thread) ?? { reads: 0, edited: false, ref: record.ref, at: record.at }
    if (state.edited) {
      return
    }
    if (record.kind === 'edit') {
      if (state.reads >= FRICTION.searchRun) {
        this.add(
          'search_run',
          null,
          {},
          { ...record, ref: state.ref, at: state.at, calls: state.reads, seconds: secondsBetween(state.at, record.at) },
        )
      }
      this.reading.set(record.thread, { ...state, edited: true })
      return
    }
    if (READS.has(record.kind) && !record.toolSearch) {
      this.reading.set(
        record.thread,
        state.reads === 0
          ? { ...state, reads: 1, ref: record.ref, at: record.at }
          : { ...state, reads: state.reads + 1 },
      )
    }
  }

  private end(record: Of<'end'>): void {
    const call = this.calls.get(record.callId)
    if (call === undefined) {
      return
    }
    this.calls.delete(record.callId)
    const key = `${call.thread}\u0000${call.tool}`
    const before = this.failed.get(key)
    if (record.status === 'error') {
      this.failure(call, record, before)
      this.failed.set(key, {
        shape: call.shape,
        fields: record.fields,
        at: record.at,
        ref: record.ref,
        edits: this.edits.get(call.thread) ?? 0,
      })
    } else if (record.status === 'ok' && before !== undefined) {
      this.failed.delete(key)
      if (before.shape.hash !== call.shape.hash && !call.shell) {
        const changed = changedKeys(before.shape, call.shape)
        this.add(
          'bad_args',
          call.tool,
          { ...withoutExit(before.fields), changed },
          { ...record, ref: before.ref, at: before.at, calls: 1, seconds: secondsBetween(before.at, record.at) },
        )
      }
    } else if (record.status === 'denied' && !this.denied.has(record.callId)) {
      this.add('denied', call.tool, prefixed(call.prefix), { ...record, calls: 1 })
    }
  }

  private failure(call: OpenCall, record: Of<'end'>, before: Failure | undefined): void {
    const edits = this.edits.get(call.thread) ?? 0
    if (before?.edits === edits && before.shape.hash === call.shape.hash) {
      this.add(
        'repeat_failure',
        call.tool,
        { ...record.fields, ...prefixed(call.prefix) },
        { ...record, calls: 1, seconds: secondsBetween(before.at, record.at) },
      )
    }
  }

  private policy(record: Of<'policy'>): void {
    this.denied.add(record.callId)
    const prefix = this.calls.get(record.callId)?.prefix ?? null
    this.add(record.classifier ? 'classifier' : 'denied', record.tool, prefixed(prefix), { ...record, calls: 1 })
  }

  private turnEnd(record: Of<'turn_end'>): void {
    if (record.thread !== '') {
      return
    }
    this.turnEnds.push(record.at)
    if (record.status === 'error') {
      this.add('turn_error', null, record.fields, { ...record, seconds: Math.round(record.ms / 1000) })
    } else if (record.status === 'interrupted') {
      this.add('interrupted', null, {}, record)
    }
    for (const repeat of this.repeats.values()) {
      if (repeat.count >= FRICTION.loopRepeats) {
        this.add('loop', repeat.tool, {}, { ...record, ref: repeat.ref, at: repeat.at, calls: repeat.count })
      }
    }
    this.repeats.clear()
    this.reading.clear()
    this.failed.clear()
    this.edits.clear()
  }

  private prompt(record: Of<'prompt'>): void {
    if (!record.owner || record.retry) {
      return
    }
    const last = this.lastOwner
    if (record.interrupted) {
      this.add('correction', null, { signal: 'interrupt' }, record)
    } else if (
      last !== null &&
      last.hash === record.hash &&
      secondsBetween(last.at, record.at) <= FRICTION.restateSeconds
    ) {
      this.add('correction', null, { signal: 'restated' }, record)
    }
    this.lastOwner = { hash: record.hash, at: record.at }
  }

  private audit(record: Of<'audit'>): void {
    if (record.kind === 'limit') {
      const since = this.turnEnds.at(-1)
      const seconds = since === undefined ? 0 : secondsBetween(since, record.at)
      this.add('limit_wait', null, record.limitKind === null ? {} : { limit_kind: record.limitKind }, {
        ...record,
        seconds,
      })
      return
    }
    this.add('refusal', null, { refusal: record.kind, ...(record.host === null ? {} : { host: record.host }) }, record)
  }

  /** Ends the read: each request with its outcome and wait, and what followed a timeout. */
  finish(): Occurrence[] {
    for (const [index, request] of this.requests.entries()) {
      if (request.outcome === null) {
        continue
      }
      const seconds = request.decidedAt === null ? 0 : secondsBetween(request.at, request.decidedAt)
      const then =
        request.outcome === 'timed_out' ? { then: this.afterTimeout(request, this.requests.slice(index + 1)) } : {}
      this.add(
        'permission',
        request.tool,
        { ...prefixed(request.prefix), outcome: request.outcome, ...then },
        { ...request, seconds },
      )
    }
    this.requests.length = 0
    return this.found
  }

  private afterTimeout(
    request: Of<'request'>,
    later: readonly Of<'request'>[],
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
    const ended = this.turnEnds.find((at) => at >= decided)
    return ended !== undefined && secondsBetween(decided, ended) <= FRICTION.timeoutEndSeconds
      ? 'turn_ended'
      : 'carried_on'
  }
}

const prefixed = (prefix: string | null): FrictionFields => (prefix === null ? {} : { prefix })

function withoutExit(fields: FrictionFields): FrictionFields {
  return Object.fromEntries(Object.entries(fields).filter(([key]) => key !== 'exit'))
}

/** Every occurrence in the records, oldest first. */
export function detectFriction(records: Iterable<FrictionRecord>): Occurrence[] {
  const detector = new FrictionDetector()
  for (const record of records) {
    detector.read(record)
  }
  return detector.finish()
}
