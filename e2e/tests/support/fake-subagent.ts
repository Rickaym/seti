import { randomUUID } from 'node:crypto'

/** What a prompt asks for to have the agent start one more background subagent, named after it. */
const SUBAGENT_PROMPT = /start one more subagent named (.+)$/

/** The prompt that starts a background subagent with this description. */
export const subagentPrompt = (description: string) => `Please start one more subagent named ${description}`

type Emit = (m: Record<string, unknown> & { type: string }) => void

/** Plays a turn that starts a background subagent, which Seti adds to the agent's subagents list. */
export class SubagentPlayer {
  private readonly emit: Emit

  constructor(emit: Emit) {
    this.emit = emit
  }

  /** Plays the turn the prompt asks for, or returns null for any other prompt. */
  play(prompt: string): Promise<void> | null {
    const description = SUBAGENT_PROMPT.exec(prompt)?.[1]
    if (description === undefined) {
      return null
    }
    const id = `toolu_more_${randomUUID().slice(0, 8)}`
    const task = `a_more_${randomUUID().slice(0, 8)}`
    const input = { description, subagent_type: 'general-purpose', prompt: description, run_in_background: true }
    this.emit({
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        id: randomUUID(),
        type: 'message',
        role: 'assistant',
        model: 'claude-fake',
        content: [{ type: 'tool_use', id, name: 'Agent', input }],
      },
    })
    this.emit({
      type: 'system',
      subtype: 'task_started',
      task_id: task,
      tool_use_id: id,
      description,
      subagent_type: 'general-purpose',
      is_backgrounded: true,
      spawn_depth: 1,
      task_type: 'local_agent',
    })
    this.emit({
      type: 'user',
      parent_tool_use_id: null,
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: id, content: `Async agent launched.\nagentId: ${task}` }],
      },
    })
    return Promise.resolve()
  }
}
