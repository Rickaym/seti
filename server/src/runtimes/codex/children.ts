import { z } from 'zod'
import type { RpcCall } from '../json-rpc.js'

const envelope = z.looseObject({ threadId: z.string() })
const activity = z.looseObject({
  item: z.looseObject({
    type: z.literal('subAgentActivity'),
    agentThreadId: z.string(),
    agentPath: z.string(),
  }),
})
export const childActivity = (message: RpcCall) =>
  message.method.startsWith('item/') && activity.safeParse(message.params).success

const threadState = envelope.extend({ status: z.looseObject({ type: z.string() }) })
const turnNote = z.looseObject({ turn: z.looseObject({ id: z.string() }) })
const spawned = z.looseObject({
  thread: z.looseObject({
    source: z.looseObject({
      subAgent: z.looseObject({
        thread_spawn: z.looseObject({ parent_thread_id: z.string(), agent_path: z.string() }),
      }),
    }),
  }),
})

/** The app-server multiplexes the parent and all of its children over one connection. */
export class Children {
  private readonly names = new Map<string, { parent: string; path: string }>()
  readonly running = new Map<string, string>()

  /** The child whose turn starts here before the call that names it was reported, or null. */
  unnamed(message: RpcCall, root: string): string | null {
    const threadId = envelope.safeParse(message.params).data?.threadId
    const known = threadId === undefined || threadId === root || this.names.has(threadId)
    return known || message.method !== 'turn/started' ? null : threadId
  }

  /** Takes a child's name and parent from Codex's own record of its thread. */
  named(threadId: string, record: unknown, root: string): void {
    const spawn = spawned.safeParse(record).data?.thread.source.subAgent.thread_spawn
    if (spawn !== undefined) {
      const parent = spawn.parent_thread_id === root ? '' : spawn.parent_thread_id
      this.names.set(threadId, { parent, path: spawn.agent_path })
    }
  }

  /** A closed child cannot finish its turn. Finalize it through the ordinary job and approval path. */
  lostTurn(message: RpcCall, root: string): RpcCall | null {
    if (message.method !== 'thread/closed' && message.method !== 'thread/status/changed') {
      return null
    }
    const threadId = envelope.safeParse(message.params).data?.threadId
    if (threadId === undefined || threadId === root) {
      return null
    }
    const status =
      message.method === 'thread/closed' ? 'closed' : threadState.safeParse(message.params).data?.status.type
    if (status !== 'closed' && status !== 'systemError' && status !== 'notLoaded') {
      return null
    }
    const id = this.running.get(threadId)
    if (id === undefined) {
      return null
    }
    const reason = status === 'systemError' ? 'reported a system error' : 'closed'
    return {
      method: 'turn/completed',
      params: {
        threadId,
        turn: {
          id,
          status: 'failed',
          items: [],
          error: {
            message: `Codex subagent ${reason} before reporting a result. Check its transcript before retrying.`,
          },
        },
      },
    }
  }

  note(message: RpcCall, root: string) {
    const thread = envelope.safeParse(message.params).data?.threadId ?? root
    const own = thread === root
    if (message.method === 'item/started') {
      const item = activity.safeParse(message.params).data?.item
      if (item !== undefined) {
        this.names.set(item.agentThreadId, { parent: own ? '' : thread, path: item.agentPath })
      }
    }
    if (own || (message.method !== 'turn/started' && message.method !== 'turn/completed')) {
      return { own }
    }
    const turn = turnNote.safeParse(message.params).data?.turn
    if (turn === undefined) {
      return { own }
    }
    if (message.method === 'turn/started') {
      this.running.set(thread, turn.id)
    } else if (this.running.get(thread) !== turn.id) {
      // A late completion must not release a newer turn's job or its pending requests.
      return { own, obsolete: true }
    } else {
      this.running.delete(thread)
    }
    return { own, child: this.names.get(thread) ?? { parent: '', path: thread } }
  }
}
