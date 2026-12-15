import { claudeToolCall } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { editStat, liveSentence, shellPurpose, toolSentence } from '@/lib/tool-sentence'

const call = (name: string, input: Record<string, unknown>) => claudeToolCall(`toolu_${name}`, name, input)

describe('toolSentence', () => {
  it('names a command by its own sentence alone, live or done, and never mixes in the command', () => {
    const run = call('Bash', { command: 'pnpm test orders', description: '  Run the route\n tests ' })
    const said = { text: 'Run the route tests', detail: '', purpose: true }
    expect(toolSentence(run, true)).toEqual(said)
    expect(toolSentence(run, false)).toEqual(said)
  })

  it('names a command without a sentence by what it runs, live or done', () => {
    const bare = call('Bash', { command: 'git status', description: ' ' })
    expect(toolSentence(bare, true)).toEqual({ text: 'Running git status', detail: '', purpose: false })
    expect(toolSentence(bare, false).text).toBe('Ran git status')
  })

  it('takes the sentence a runtime put on the shell facts when the input carries none', () => {
    const shell = { action: 'run' as const, command: 'ls', description: 'List' }
    const gemini = { ...call('run_shell_command', {}), kind: 'shell' as const, shell }
    expect(toolSentence(gemini, false).text).toBe('List')
    expect(shellPurpose(gemini)).toBe('List')
  })

  it('names reads and edits by the end of their path, an edit with its line counts', () => {
    expect(toolSentence(call('Read', { file_path: '/work/api/src/routes/orders.ts' }), false).text).toBe(
      'Read src/routes/orders.ts',
    )
    const edit = call('Edit', { file_path: '/work/api/src/db.ts', old_string: 'a\nb', new_string: 'a\nc\nd' })
    expect(toolSentence(edit, false)).toEqual({ text: 'Edited api/src/db.ts', detail: '+2 -1', purpose: false })
  })

  it('names a plan update and an unknown tool plainly', () => {
    expect(toolSentence(call('TodoWrite', { todos: [] }), false).text).toBe('Updated the plan')
    expect(toolSentence(call('mcp__github__create_issue', { title: 'Bug' }), false)).toEqual({
      text: 'create_issue',
      detail: 'Bug',
      purpose: false,
    })
  })
})

describe('liveSentence', () => {
  it('says what a running call does in plain words, never as a count of calls', () => {
    expect(liveSentence(call('Bash', { command: 'pnpm lint', description: 'Lint the sources' }))).toBe(
      'Lint the sources',
    )
    expect(liveSentence(call('Bash', { command: 'pnpm lint' }))).toBe('Running pnpm lint')
    expect(liveSentence(call('Read', { file_path: '/work/api/src/db.ts' }))).toBe('Reading api/src/db.ts')
    expect(liveSentence(call('Grep', { pattern: 'TODO' }))).toBe('Searching for TODO')
    expect(liveSentence(call('mcp__github__create_issue', { title: 'Bug' }))).toBe('Calling github create issue')
    expect(liveSentence(call('Skill', { skill: 'review' }))).toBe('Using Skill')
  })
})

describe('editStat', () => {
  it('counts a new file as added lines only, and nothing for a call that writes no text', () => {
    expect(editStat(call('Write', { file_path: '/a.ts', content: 'one\ntwo' }))).toEqual({ added: 2, removed: 0 })
    expect(editStat(call('Read', { file_path: '/a.ts' }))).toBeNull()
  })
})
