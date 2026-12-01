import { INPUT_MODES, SETI_CONTROL_LEVELS, type SetiControlLevel } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { tasks } from '../db.js'
import { systemAppend } from '../session-options.js'
import { renderGuide } from '../seti-guide.js'
import { toolsFor } from './levels.js'

createApp()
let count = 0

async function promptOf(level: SetiControlLevel, sandbox: boolean): Promise<string> {
  const id = `always-load-${String(++count)}`
  await tasks.insert({
    id,
    title: `Prompt ${String(count)}`,
    repo_id: null,
    cwd: '/tmp',
    worktree: false,
    pr_urls: [],
    seti_control: level,
    sandbox,
  })
  const guides = INPUT_MODES.map((mode) =>
    renderGuide({ mode, setiTools: level === 'full', sandboxed: sandbox, requests: level !== 'off' }),
  )
  return [await systemAppend(id), ...guides].join('\n')
}

describe('the tools Seti names in its instructions to agents', () => {
  it('are always loaded, so no agent calls one without its schema', async () => {
    const named = new Set<string>()
    const deferred = new Set<string>()
    for (const level of SETI_CONTROL_LEVELS) {
      for (const sandbox of [true, false]) {
        const prompt = await promptOf(level, sandbox)
        for (const entry of toolsFor(level).filter((tool) => new RegExp(`\\b${tool.name}\\b`).test(prompt))) {
          named.add(entry.name)
          if (entry.alwaysLoad !== true) {
            deferred.add(entry.name)
          }
        }
      }
    }
    expect([...named]).toEqual(expect.arrayContaining(['ask_question', 'ask_secret', 'request_change']))
    expect([...deferred]).toEqual([])
  })
})
