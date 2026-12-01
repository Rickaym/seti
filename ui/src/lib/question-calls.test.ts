import type { Question } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { callQuestions, isQuestionCall } from '@/lib/question-calls'

const question = (id: string, toolUseId: string, group: string, prompt: string) =>
  ({ id, tool_use_id: toolUseId, group_id: group, prompt, position: 0 }) as Question

describe('the questions a transcript call asked', () => {
  it("takes a runtime's own question tool and Seti's ask_question, and no other tool", () => {
    expect(isQuestionCall({ kind: 'question' })).toBe(true)
    expect(isQuestionCall({ kind: 'mcp', mcp: { server: 'seti', tool: 'ask_question' } })).toBe(true)
    expect(isQuestionCall({ kind: 'mcp', mcp: { server: 'seti', tool: 'ask_secret' } })).toBe(false)
  })

  it('links by the call id, native or carried in the ask_question id, in asked order', () => {
    const all = [
      { ...question('b', 'ask_question:toolu_2', 'g2', 'Second'), position: 1 },
      question('a', 'ask_question:toolu_2', 'g2', 'First'),
      question('n', 'toolu_1', 'g1', 'Native'),
    ]
    expect(callQuestions(all, 'toolu_2', ['First', 'Second']).map(({ id }) => id)).toEqual(['a', 'b'])
    expect(callQuestions(all, 'toolu_1', ['Native']).map(({ id }) => id)).toEqual(['n'])
  })

  it('matches a call without an id by its text only when one ask_question group asked it', () => {
    const one = [question('a', 'ask_question:5f1c', 'g1', 'Ship it?')]
    expect(callQuestions(one, 'call_9', ['Ship it?']).map(({ id }) => id)).toEqual(['a'])
    const two = [...one, question('b', 'ask_question:77aa', 'g2', 'Ship it?')]
    expect(callQuestions(two, 'call_9', ['Ship it?'])).toEqual([])
  })
})
