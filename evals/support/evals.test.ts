import assert from 'node:assert/strict'
import path from 'node:path'
import { describe, it } from 'node:test'
import { EVALS_DIR, readCases } from './case.js'
import { readEvents } from './evidence.js'
import { missing, strangers, type SessionInit } from './isolation.js'

const ROOT = '/srv/run'
const notes = { name: 'notes', tools: [] }
const expected = {
  root: ROOT,
  model: 'claude-opus-5-6',
  services: [notes],
  skills: ['release-notes'],
  agents: ['page-reader'],
}
const init: SessionInit = {
  model: 'claude-opus-5-6',
  tools: ['Bash', 'mcp__seti__ask_question', 'mcp__notes__get_note'],
  mcp_servers: [
    { name: 'seti', status: 'connected' },
    { name: 'notes', status: 'connected' },
  ],
  agents: ['Explore', 'page-reader'],
  skills: ['loop', 'release-notes'],
  plugins: [{ name: 'agents-md', path: 'builtin' }],
  memory_paths: { auto: `${ROOT}/seti/memory` },
}

await describe('the runner', async () => {
  await it('a session with only what Seti and the case gave it has no strangers', () => {
    assert.deepEqual(strangers(init, expected), [])
    assert.deepEqual(missing(init, [notes]), [])
  })

  await it('anything of the user in a session is a stranger', () => {
    const user: SessionInit = {
      model: 'claude-opus-5-5',
      tools: [...init.tools, 'mcp__mail__send', 'NewTool'],
      mcp_servers: [...init.mcp_servers, { name: 'mail', status: 'connected' }],
      agents: ['reviewer'],
      skills: ['write-email'],
      plugins: [{ name: 'chat', path: '/home/someone/.claude/plugins/chat' }],
      memory_paths: { auto: '/home/someone/.claude/memory' },
    }
    assert.deepEqual(strangers(user, expected), [
      'tool mcp__mail__send',
      'tool NewTool',
      'MCP server mail',
      'subagent reviewer',
      'skill write-email',
      'plugin chat',
      'memory folder /home/someone/.claude/memory',
      'model claude-opus-5-5',
    ])
  })

  await it('a service that did not connect is missing', () => {
    const failed = { ...init, mcp_servers: [{ name: 'notes', status: 'failed' }] }
    assert.deepEqual(missing(failed, [notes]), ['notes'])
  })

  await it('a call keeps the turn it began in and its place among the others', () => {
    const call = (callId: string) => ({ callId, name: 'Bash', input: { command: callId } })
    const base = { v: 1, thread: '' } as const
    const { calls, reply } = readEvents([
      { ...base, type: 'tool.started', call: call('first') },
      { ...base, type: 'tool.ended', callId: 'first', status: 'ok', result: { text: 'done' } },
      { ...base, type: 'turn.ended', status: 'ok', result: '' },
      { ...base, type: 'tool.started', call: call('second') },
      { ...base, type: 'message', id: 'm', role: 'agent', text: 'Waiting.' },
    ] as unknown as Parameters<typeof readEvents>[0])
    assert.deepEqual(
      calls.map(({ turn, status, began, ended }) => ({ turn, status, began, ended })),
      [
        { turn: 0, status: 'ok', began: 0, ended: 1 },
        { turn: 1, status: 'open', began: 3, ended: Infinity },
      ],
    )
    assert.equal(reply, 'Waiting.')
  })

  await it('every case in the repository can be read', () => {
    assert.ok(readCases(path.join(EVALS_DIR, 'cases'), []).length > 0)
  })
})
