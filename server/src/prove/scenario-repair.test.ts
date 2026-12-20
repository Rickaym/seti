import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import type { Api } from './api.js'
import { Budget } from './results.js'
import { correctRepair, repairMatrix } from './scenario-repair.js'
import type { Side } from './scenario-workers.js'

const sides: [Side, Side] = [
  { runtime: 'claude', model: 'haiku' },
  { runtime: 'codex', model: 'test' },
]
const fixed = { delays: [1, 2, 4, 8], attempts: 5, channels: { mail: true, push: false }, region: 'west' }

function rig(root: string, lie = false) {
  let id = 0
  let cwd = ''
  let side = sides[0]
  let turns = 0
  let moves = 0
  const client: Api = {
    async get<T>(url: string) {
      if (url.includes('/messages?')) {
        const payload = Array.from({ length: turns }, () => ({
          type: 'turn.ended',
          thread: '',
          status: 'ok',
          costUsd: 1,
        }))
        payload.push({ type: 'turn.ended', thread: 'child', status: 'error', costUsd: 0 })
        return Promise.resolve({ messages: [{ kind: 'events', payload }] } as T)
      }
      if (url.endsWith('/permission-requests')) {
        return Promise.resolve([] as T)
      }
      return Promise.resolve({ ...side, status: 'idle', cost_usd: turns } as T)
    },
    async send<T>(_method: string, url: string, body?: unknown) {
      if (url.endsWith('/start')) {
        side = body as Side
        cwd = fs.mkdtempSync(path.join(root, 'task-'))
        turns = 1
        return Promise.resolve({ id: String(++id), cwd } as T)
      }
      if (url.endsWith('/restart')) {
        moves++
        side = body as Side
      }
      if (url.endsWith('/messages')) {
        turns++
        if (!lie) {
          fs.writeFileSync(
            path.join(cwd, 'retry.json'),
            JSON.stringify({ ...fixed, channels: { mail: true, push: turns === 3 } }),
          )
        }
      }
      return Promise.resolve(undefined as T)
    },
  }
  return { client, moves: () => moves }
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-repair-'))
  return {
    root,
    close: () => {
      fs.rmSync(root, { recursive: true, force: true })
    },
  }
}

it('checks the actual edits in all four routes, ignoring late child completions', async () => {
  const { root, close } = fixture()
  try {
    const test = rig(root)
    const budget = new Budget(20)
    const rows = await repairMatrix(test.client, sides, budget)
    expect(test.moves()).toBe(2)
    expect(rows.map((row) => row.outcome)).toEqual(['pass', 'pass', 'pass', 'pass'])
    expect(budget.total).toBe(12)
  } finally {
    close()
  }
})

it('rejects a successful reply without edits, respects the budget and refuses links', async () => {
  const { root, close } = fixture()
  try {
    const rows = await repairMatrix(rig(root, true).client, sides, new Budget(1))
    expect(rows.map((row) => row.outcome)).toEqual(['fail', 'skipped', 'skipped', 'skipped'])
    const target = path.join(root, 'target')
    fs.writeFileSync(target, JSON.stringify(fixed))
    const link = path.join(root, 'link')
    fs.symlinkSync(target, link)
    expect(() => correctRepair(link, false)).toThrow()
  } finally {
    close()
  }
})
