import { expect, it } from 'vitest'
import { Children } from './children.js'
import { codexReport } from './reports.js'

const turn = (threadId: string, id: string) => ({ method: 'turn/started', params: { threadId, turn: { id } } })

it.each(['closed', 'systemError', 'notLoaded'])(
  'finishes a lost child once on %s and leaves siblings alone',
  (status) => {
    const children = new Children()
    children.note(turn('worker', 'a'), 'root')
    children.note(turn('sibling', 'b'), 'root')
    const terminal = {
      method: status === 'closed' ? 'thread/closed' : 'thread/status/changed',
      params: { threadId: 'worker', status: { type: status } },
    }
    const lost = children.lostTurn(terminal, 'root')
    if (lost === null) {
      throw new Error('lost child was not finalized')
    }
    const result = children.note(lost, 'root')
    if (result.child === undefined) {
      throw new Error('no worker identity')
    }
    expect(codexReport('root', lost, { child: result.child }).events).toMatchObject([
      { type: 'tool.ended', status: 'error', callId: 'worker' },
      { type: 'job.ended', status: 'failed', jobId: 'worker' },
    ])
    expect([...children.running.keys()]).toEqual(['sibling'])
    expect(children.lostTurn(terminal, 'root')).toBeNull()
    children.note(turn('worker', 'next'), 'root')
    expect(children.note(lost, 'root').obsolete).toBe(true)
    expect(children.running.get('worker')).toBe('next')
  },
)

it('leaves a quiet worker running and reports failed launches', () => {
  const children = new Children()
  children.note(turn('worker', 'a'), 'root')
  expect(
    children.lostTurn(
      { method: 'thread/status/changed', params: { threadId: 'worker', status: { type: 'idle' } } },
      'root',
    ),
  ).toBeNull()
  expect(
    codexReport('root', {
      method: 'item/completed',
      params: {
        threadId: 'root',
        item: {
          type: 'collabAgentToolCall',
          id: 'spawn',
          tool: 'spawnAgent',
          status: 'completed',
          receiverThreadIds: [],
          agentsStates: { worker: { status: 'errored', message: 'Worker limit reached' } },
        },
      },
    }).events,
  ).toMatchObject([{ type: 'tool.ended', status: 'error', result: { text: 'Worker limit reached' } }])
})
