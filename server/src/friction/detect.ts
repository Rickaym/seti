import type { FrictionFields, FrictionKind } from '@seti/shared'
import type { AwayDenial } from '../store/friction.js'
import { changedKeys, isValidation, type CallShape } from './fields.js'
import {
  permissionOccurrences,
  deniedWhileAway,
  prefixed,
  refusedCalls,
  secondsBetween,
  type Occurrence,
  type Request,
  withoutExit,
} from './permissions.js'
import type { FrictionRecord } from './records.js'
import { FRICTION } from './thresholds.js'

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
  /** Seti refused it with no request: the user was away, or its server needs a sign-in. */
  refusedBy: 'away' | 'sign_in' | null
}

interface Failure extends Where {
  shape: CallShape
  fields: FrictionFields
  /** Edits the thread had made when it failed, so a repeat after an edit is not the same failure. */
  edits: number
}

/** A call its arguments failed, waiting for the next call of its tool to show a fix. */
interface Fix extends Failure {
  next: string | null
}

interface Repeat extends Where {
  tool: string
  count: number
}

interface Reading extends Where {
  reads: number
  edited: boolean
}

const READS = new Set(['read', 'search'])

const threadTool = (call: Pick<OpenCall, 'thread' | 'tool'>) => `${call.thread}\u0000${call.tool}`

/**
 * Finds friction in one agent's records, oldest first, with no model: each detector reads only
 * tool names, argument hashes, command words and structured error fields.
 */
class FrictionDetector {
  readonly found: Occurrence[] = []
  private readonly calls = new Map<string, OpenCall>()
  /** Each call's command words, kept past its end for a policy row written after the result. */
  private readonly prefixes = new Map<string, string | null>()
  private readonly failed = new Map<string, Failure>()
  private readonly fixes = new Map<string, Fix>()
  private readonly repeats = new Map<string, Map<string, Repeat>>()
  private readonly reading = new Map<string, Reading>()
  private readonly edits = new Map<string, number>()
  private readonly denied = new Set<string>()
  private readonly turnEnds: string[] = []
  private readonly requests: Request[] = []
  private lastOwner: { hash: string; at: string } | null = null
  /** Claude Code ends an interrupted turn as an error; its notice row marks the interrupt. */
  private interruptSeen = false
  private pendingInterrupt: Where | null = null
  private interruptCounted = false

  private readonly refused: ReadonlySet<string>
  private readonly away: readonly AwayDenial[]

  constructor(refused: ReadonlySet<string>, away: readonly AwayDenial[]) {
    this.refused = refused
    this.away = away
  }

  private refusedBy(record: Of<'call'>): OpenCall['refusedBy'] {
    if (record.signIn) {
      return 'sign_in'
    }
    return deniedWhileAway(this.away, record) ? 'away' : null
  }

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
      case 'interrupt':
        this.interruptSeen ||= record.thread === ''
        break
      case 'host': {
        const port = record.port === undefined ? {} : { port: record.port }
        this.add('refusal', null, { refusal: 'host', host: record.host, ...port }, record)
        break
      }
      case 'resumed':
        this.pendingInterrupt = null
        this.interruptSeen = false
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
    const call = {
      tool: record.tool,
      shell: record.kind === 'shell',
      shape: record.shape,
      prefix: record.prefix,
      thread: record.thread,
      refusedBy: this.refusedBy(record),
    }
    this.calls.set(record.callId, call)
    this.prefixes.set(record.callId, record.prefix)
    const fix = this.fixes.get(threadTool(call))
    if (fix?.next === null) {
      fix.next = record.callId
    } else if (fix !== undefined) {
      this.fixes.delete(threadTool(call))
    }
    this.repeat(record)
    this.readOrEdit(record)
  }

  /** Counts the same call again; any call but a read may change state, which ends the others' runs. */
  private repeat(record: Of<'call'>): void {
    const runs = this.repeats.get(record.thread) ?? new Map<string, Repeat>()
    const key = `${record.tool}\u0000${record.shape.hash}`
    if (!READS.has(record.kind)) {
      for (const [other, run] of runs) {
        if (other !== key) {
          this.loop(run)
          runs.delete(other)
        }
      }
    }
    if (!record.polling) {
      const seen = runs.get(key)
      runs.set(key, {
        tool: record.tool,
        count: (seen?.count ?? 0) + 1,
        ref: seen?.ref ?? record.ref,
        at: seen?.at ?? record.at,
      })
    }
    this.repeats.set(record.thread, runs)
  }

  private loop(run: Repeat): void {
    if (run.count >= FRICTION.loopRepeats) {
      this.add('loop', run.tool, {}, { ...run, calls: run.count })
    }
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
        const seconds = secondsBetween(state.at, record.at)
        this.add('search_run', null, {}, { ref: state.ref, at: state.at, calls: state.reads, seconds })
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
    const key = threadTool(call)
    if (call.refusedBy !== null && record.status !== 'ok') {
      this.refusedBySeti(call, record)
      return
    }
    const turnedDown = this.denied.has(record.callId) || this.refused.has(record.callId)
    if (turnedDown || record.status === 'denied' || record.status === 'cancelled') {
      if (record.status === 'denied' && !turnedDown) {
        this.add('denied', call.tool, prefixed(call.prefix), { ...record, calls: 1 })
      }
      if (this.fixes.get(key)?.next === record.callId) {
        this.fixes.delete(key)
      }
      return
    }
    if (record.status === 'error') {
      this.failure(call, record)
    } else {
      this.succeeded(call, record)
    }
  }

  /** A call Seti turned down with no request counts as that refusal, never as a failure. */
  private refusedBySeti(call: OpenCall, record: Of<'end'>): void {
    if (this.fixes.get(threadTool(call))?.next === record.callId) {
      this.fixes.delete(threadTool(call))
    }
    if (call.refusedBy === 'sign_in') {
      this.add('refusal', call.tool, { refusal: 'sign_in' }, { ...record, calls: 1 })
    } else {
      this.add('denied', call.tool, { ...prefixed(call.prefix), reason: 'away' }, { ...record, calls: 1 })
    }
  }

  private failure(call: OpenCall, record: Of<'end'>): void {
    const key = threadTool(call)
    const edits = this.edits.get(call.thread) ?? 0
    const before = this.failed.get(key)
    if (before?.edits === edits && before.shape.hash === call.shape.hash) {
      this.add(
        'repeat_failure',
        call.tool,
        { ...record.fields, ...prefixed(call.prefix) },
        { ...record, calls: 1, seconds: secondsBetween(before.at, record.at) },
      )
    }
    const failure = { shape: call.shape, fields: record.fields, at: record.at, ref: record.ref, edits }
    this.failed.set(key, failure)
    if (!call.shell && isValidation(record.fields)) {
      this.fixes.set(key, { ...failure, next: null })
    } else if (this.fixes.get(key)?.next === record.callId) {
      this.fixes.delete(key)
    }
  }

  /** A success fixes a failure only as the next call of its tool, with other arguments, soon after. */
  private succeeded(call: OpenCall, record: Of<'end'>): void {
    const key = threadTool(call)
    this.failed.delete(key)
    const fix = this.fixes.get(key)
    if (fix?.next !== record.callId) {
      return
    }
    this.fixes.delete(key)
    const seconds = secondsBetween(fix.at, record.at)
    if (fix.shape.hash !== call.shape.hash && seconds <= FRICTION.fixSeconds) {
      const changed = changedKeys(fix.shape, call.shape)
      const fields = { ...withoutExit(fix.fields), changed }
      this.add('bad_args', call.tool, fields, { ref: fix.ref, at: fix.at, calls: 1, seconds })
    }
  }

  private policy(record: Of<'policy'>): void {
    this.denied.add(record.callId)
    const prefix = this.prefixes.get(record.callId) ?? null
    this.add(record.classifier ? 'classifier' : 'denied', record.tool, prefixed(prefix), { ...record, calls: 1 })
  }

  private turnEnd(record: Of<'turn_end'>): void {
    if (record.thread !== '') {
      return
    }
    this.turnEnds.push(record.at)
    const interrupted = record.status === 'interrupted' || (record.status === 'error' && this.interruptSeen)
    if (interrupted) {
      this.interrupted(record)
    } else if (record.status === 'error') {
      this.add('turn_error', null, record.fields, { ...record, seconds: Math.round(record.ms / 1000) })
    }
    this.interruptSeen = false
    this.interruptCounted = false
    for (const runs of this.repeats.values()) {
      runs.forEach((run) => {
        this.loop(run)
      })
    }
    for (const state of [this.repeats, this.reading, this.failed, this.fixes, this.edits]) {
      state.clear()
    }
  }

  /** Holds an interrupt until the next message shows whether the owner's message caused it. */
  private interrupted(where: Where): void {
    if (this.interruptCounted) {
      return
    }
    this.flushInterrupt()
    this.pendingInterrupt = { at: where.at, ref: where.ref }
  }

  private flushInterrupt(): void {
    if (this.pendingInterrupt !== null) {
      this.add('interrupted', null, {}, this.pendingInterrupt)
      this.pendingInterrupt = null
    }
  }

  private prompt(record: Of<'prompt'>): void {
    const ownerInterrupt = record.owner && record.interrupted && !record.retry
    if (ownerInterrupt && this.pendingInterrupt !== null) {
      this.pendingInterrupt = null
    } else {
      this.flushInterrupt()
      this.interruptCounted = ownerInterrupt
    }
    if (!record.owner || record.retry) {
      return
    }
    const last = this.lastOwner
    if (ownerInterrupt) {
      this.add('correction', null, { signal: 'interrupt' }, record)
    } else if (
      last?.hash === record.hash &&
      record.words >= FRICTION.restateWords &&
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
      const fields = record.limitKind === null ? {} : { limit_kind: record.limitKind }
      this.add('limit_wait', null, fields, { ...record, seconds })
      return
    }
    this.add('refusal', null, { refusal: record.kind, ...(record.host === null ? {} : { host: record.host }) }, record)
  }

  /** Ends the read: an interrupt still held, and each request with its outcome and wait. */
  finish(): Occurrence[] {
    this.flushInterrupt()
    this.found.push(...permissionOccurrences(this.requests, this.turnEnds))
    return this.found
  }
}

/**
 * Every occurrence in the records, oldest first; occurrences found from requests come last.
 * `away` names the calls Away denied, which Claude Code reports as failed calls.
 */
export function detectFriction(records: readonly FrictionRecord[], away: readonly AwayDenial[] = []): Occurrence[] {
  const detector = new FrictionDetector(refusedCalls(records), away)
  for (const record of records) {
    detector.read(record)
  }
  return detector.finish()
}
