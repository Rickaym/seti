import { claudeToolCall } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { editStat, toolSentence } from '@/lib/tool-sentence'

const call = (name: string, input: Record<string, unknown>) => claudeToolCall(`toolu_${name}`, name, input)

describe('toolSentence', () => {
  it('names a command by what it runs, live or done, with its description as the detail', () => {
    const run = call('Bash', { command: 'pnpm test orders', description: 'Run the route tests' })
    expect(toolSentence(run, true)).toEqual({ text: 'Running pnpm test orders', detail: 'Run the route tests' })
    expect(toolSentence(run, false).text).toBe('Ran pnpm test orders')
    expect(toolSentence(call('Bash', { command: 'git status' }), false)).toEqual({ text: 'Ran git status', detail: '' })
  })

  it('names reads and edits by the end of their path, an edit with its line counts', () => {
    expect(toolSentence(call('Read', { file_path: '/work/api/src/routes/orders.ts' }), false).text).toBe(
      'Read src/routes/orders.ts',
    )
    const edit = call('Edit', { file_path: '/work/api/src/db.ts', old_string: 'a\nb', new_string: 'a\nc\nd' })
    expect(toolSentence(edit, false)).toEqual({ text: 'Edited api/src/db.ts', detail: '+2 -1' })
  })

  it('names a plan update and an unknown tool plainly', () => {
    expect(toolSentence(call('TodoWrite', { todos: [] }), false).text).toBe('Updated the plan')
    expect(toolSentence(call('mcp__github__create_issue', { title: 'Bug' }), false)).toEqual({
      text: 'create_issue',
      detail: 'Bug',
    })
  })
})

describe('editStat', () => {
  it('counts a new file as added lines only, and nothing for a call that writes no text', () => {
    expect(editStat(call('Write', { file_path: '/a.ts', content: 'one\ntwo' }))).toEqual({ added: 2, removed: 0 })
    expect(editStat(call('Read', { file_path: '/a.ts' }))).toBeNull()
  })
})
