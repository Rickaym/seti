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

const turnNote = z.looseObject({ turn: z.looseObject({ id: z.string() }) })

/** The app-server multiplexes the parent and all of its children over one connection. */
export class Children {
  private readonly names = new Map<string, { parent: string; path: string }>()
  readonly running = new Map<string, string>()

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
    } else if (this.running.get(thread) === turn.id) {
      this.running.delete(thread)
    }
    return { own, child: this.names.get(thread) ?? { parent: '', path: thread } }
  }
}
