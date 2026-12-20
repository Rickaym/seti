import { ChildProcess } from 'node:child_process'
import { expect, it } from 'vitest'
import { JsonRpc } from '../json-rpc.js'
import { ReportQueue } from '../report-queue.js'
import { Asks } from './asks.js'

it('isolates identical command IDs and pending approvals across sibling threads', () => {
  const decisions: { command: string | undefined; signal: AbortSignal }[] = []
  const asks = new Asks({
    root: () => 'root',
    rpc: new JsonRpc(new ChildProcess()),
    reports: new ReportQueue(),
    decide: async (call, signal) => {
      decisions.push({ command: call.shell?.command, signal })
      return new Promise(() => undefined)
    },
  })
  for (const threadId of ['first', 'second']) {
    asks.note({
      method: 'item/started',
      params: {
        threadId,
        item: { type: 'commandExecution', id: 'same', command: `make ${threadId}`, cwd: '/work', status: 'inProgress' },
      },
    })
  }
  for (const threadId of ['first', 'second']) {
    asks.take({ method: 'item/commandExecution/requestApproval', id: threadId, params: { threadId, itemId: 'same' } })
  }
  expect(decisions.map((d) => d.command)).toEqual(['make first', 'make second'])
  asks.note({ method: 'turn/completed', params: { threadId: 'first' } })
  expect(decisions.map((d) => d.signal.aborted)).toEqual([true, false])
  asks.dropAll()
})
