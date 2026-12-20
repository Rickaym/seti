import type { RuntimeEvent } from '../../events.js'
import { agentMessage, turnParams } from './shapes.js'

/** Codex v2 acknowledges a spawn immediately. The child turn is the actual lifetime of the work. */
export function childEvents(
  method: string,
  params: unknown,
  child: string,
  { parent, path }: { parent: string; path: string },
): RuntimeEvent[] {
  const { turn } = turnParams.parse(params)
  const base = { v: 1, thread: parent } as const
  const job = { ...base, jobId: child, callId: child }
  if (method === 'turn/started') {
    const label = path.split('/').at(-1) ?? child
    return [
      {
        ...base,
        type: 'tool.started',
        call: {
          callId: child,
          kind: 'subagent',
          name: 'spawn_agent',
          input: { task_name: path },
          subagent: { label, name: path, thread: child, background: true },
        },
      },
      { ...job, type: 'job.started', label, kind: 'subagent', background: true, bySubagent: parent !== '' },
    ]
  }
  const reply = turn.items.filter((item) => item.type === 'agentMessage').at(-1)
  const text = turn.error?.message ?? (reply === undefined ? '' : agentMessage.parse(reply).text)
  const done = turn.status === 'completed'
  const failure = turn.status === 'interrupted' ? 'cancelled' : 'error'
  const ending = turn.status === 'interrupted' ? 'stopped' : 'failed'
  return [
    {
      ...base,
      type: 'tool.ended',
      callId: child,
      status: done ? 'ok' : failure,
      result: { text, images: 0, agent: { id: child, text, done } },
    },
    { ...job, type: 'job.ended', status: done ? 'completed' : ending, summary: text },
  ]
}
