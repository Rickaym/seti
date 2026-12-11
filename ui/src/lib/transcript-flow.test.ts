import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { MessageRow } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { flowEdges } from '@/lib/transcript-flow'

let nextId = 0

function sdk(payload: Record<string, unknown>): MessageRow {
  nextId += 1
  const message = { session_id: 's', uuid: String(nextId), parent_tool_use_id: null, ...payload }
  return {
    id: nextId,
    task_id: 't',
    outward: [],
    created_at: '2026-10-02T10:00:00.000Z',
    kind: 'sdk',
    payload: message as unknown as SDKMessage,
  }
}

const assistant = (content: unknown[]) => sdk({ type: 'assistant', message: { role: 'assistant', content } })
const words = (text: string) => ({ type: 'text', text })
const use = (name: string) => ({ type: 'tool_use', id: `toolu_${String(nextId)}_${name}`, name, input: {} })

describe('flowEdges', () => {
  it('reads a message of calls as tool lines at both ends', () => {
    expect(flowEdges(assistant([use('Read'), use('Bash')]))).toEqual({ starts: 'tool', ends: 'tool' })
  })

  it('starts with the words and ends with the call that follows them', () => {
    expect(flowEdges(assistant([words('Checking.'), use('Read')]))).toEqual({ starts: 'prose', ends: 'tool' })
  })

  it('reads a subagent as a card and skips blank text', () => {
    expect(flowEdges(assistant([use('Agent'), words('  ')]))).toEqual({ starts: 'card', ends: 'card' })
  })

  it('leaves out rows that are not the agent speaking', () => {
    expect(flowEdges(assistant([{ type: 'thinking', thinking: 'hm', signature: '' }]))).toBeNull()
    const prompt: MessageRow = { ...sdk({}), kind: 'prompt', payload: { text: 'Go' } }
    expect(flowEdges(prompt)).toBeNull()
  })
})
