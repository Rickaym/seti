import type { ToolCall } from '@seti/shared'
import { z } from 'zod'
import { errorText } from '../../error-text.js'
import type { RpcCall, JsonRpc } from '../json-rpc.js'
import type { ReportQueue } from '../report-queue.js'
import { askedOf, type CodexDecide } from './approvals.js'
import { codexReport } from './reports.js'

const scope = z.looseObject({ threadId: z.string().optional(), item: z.looseObject({ id: z.string() }).optional() })
type Request = RpcCall & { id: number | string }

/** An ask Seti still owes Codex an answer to. */
interface Waiting {
  thread: string
  control: AbortController
  /** Records that the ask ended without Seti's answer. */
  dropped: () => void
}

/** What answering Codex's asks needs from the session it belongs to. */
export interface AskContext {
  rpc: JsonRpc
  reports: ReportQueue
  decide: CodexDecide
  /** The agent's own thread, once Codex named it. */
  root: () => string
}

/**
 * Codex's asks of one session: each goes to Seti's decision, which may take as long as the user
 * takes; an ask Codex no longer waits for aborts its decision's signal.
 */
export class Asks {
  private readonly calls = new Map<string, Map<string, ToolCall>>()
  private readonly waiting = new Map<number | string, Waiting>()
  private readonly context: AskContext

  constructor(context: AskContext) {
    this.context = context
  }

  /** Item IDs belong to one thread. Never use a sibling's call to approve a command. */
  note(message: RpcCall): void {
    if (!['item/started', 'item/completed', 'turn/completed'].includes(message.method)) {
      return
    }
    const data = scope.safeParse(message.params).data
    const thread = data?.threadId ?? this.context.root()
    if (message.method === 'turn/completed') {
      this.calls.delete(thread)
      this.dropThread(thread)
      return
    }
    const id = data?.item?.id
    if (id === undefined) {
      return
    }
    if (message.method === 'item/completed') {
      this.calls.get(thread)?.delete(id)
      return
    }
    const [event] = codexReport(this.context.root(), message).events
    if (event?.type === 'tool.started') {
      const calls = this.calls.get(thread) ?? new Map<string, ToolCall>()
      calls.set(id, event.call)
      this.calls.set(thread, calls)
    }
  }

  take(message: Request): void {
    const thread = scope.safeParse(message.params).data?.threadId ?? this.context.root()
    const { rpc, reports, decide } = this.context
    let asked
    try {
      asked = askedOf(message.method, message.params, (id) => this.calls.get(thread)?.get(id))
    } catch (e) {
      rpc.refuse(message.id, errorText(e))
      return
    }
    if (asked === null) {
      rpc.refuse(message.id, `Seti does not answer ${message.method}`)
      return
    }
    const question = message.method === 'item/tool/requestUserInput'
    const record = (reply?: unknown) => {
      if (question) {
        reports.push(codexReport(this.context.root(), message, { reply }))
      }
    }
    record()
    const control = new AbortController()
    const ask: Waiting = {
      thread,
      control,
      dropped: () => {
        record(asked.cancelled)
      },
    }
    this.waiting.set(message.id, ask)
    const answer = (reply: unknown) => {
      if (this.waiting.get(message.id) === ask) {
        this.waiting.delete(message.id)
        rpc.answer(message.id, reply)
        record(reply)
      }
    }
    decide(asked.call, control.signal).then(
      (verdict) => {
        answer(control.signal.aborted ? asked.cancelled : asked.reply(verdict))
      },
      (e: unknown) => {
        answer(asked.reply({ allow: false, message: errorText(e) }))
      },
    )
  }

  /** Codex no longer waits for this ask, as when it resolved the ask itself. */
  drop(id: number | string | undefined): void {
    const ask = id === undefined ? undefined : this.waiting.get(id)
    if (id === undefined || ask === undefined) {
      return
    }
    this.waiting.delete(id)
    ask.control.abort()
    ask.dropped()
  }

  dropThread(thread: string): void {
    for (const [id, ask] of this.waiting) {
      if (ask.thread === thread) {
        this.drop(id)
      }
    }
  }

  dropAll(): void {
    for (const id of [...this.waiting.keys()]) {
      this.drop(id)
    }
  }
}
