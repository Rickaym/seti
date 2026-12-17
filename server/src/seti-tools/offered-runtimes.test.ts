import {
  CODEX_SETTINGS_DEFAULTS,
  passingRows,
  RUNTIME_NAMES,
  type GeminiStatus,
  type ProofRow,
  type Task,
} from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createApp } from '../app.js'
import { tasks } from '../db.js'
import { codexSettings } from '../store/codex-settings.js'
import { SETI_TOOLS } from './catalog.js'
import { callSetiTool, sessionTools, setiToolsContext } from './server.js'

const ROWS = vi.hoisted(() => ({ rows: [] as ProofRow[] }))
vi.mock('../proof-rows.js', () => ({ proofRows: () => ROWS.rows }))

vi.mock('../gemini-status.js', async (importOriginal) => {
  const actual = await importOriginal<{ geminiStatus: () => Promise<GeminiStatus> }>()
  return { ...actual, geminiStatus: async () => ({ ...(await actual.geminiStatus()), state: 'ready' as const }) }
})

ROWS.rows = [...passingRows('claude', 'opus'), ...passingRows('gemini', 'gemini-4-neon')]

createApp()

async function selfAgent(): Promise<Task> {
  const id = 'offered-runtimes-self'
  const stored = await tasks.get(id)
  if (stored !== undefined) {
    return stored
  }
  await tasks.insert({
    id,
    title: 'Self agent',
    repo_id: null,
    cwd: '/tmp',
    worktree: false,
    pr_urls: [],
    workers: true,
  })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task was not stored')
  }
  return task
}

const STARTS = ['start_task', 'restart_agent_session']

/** Every text an agent reads about a tool: its description and each argument's. */
function textsOf(name: string): string[] {
  const entry = SETI_TOOLS.find((tool) => tool.name === name)
  if (entry === undefined) {
    throw new Error(`no seti tool ${name}`)
  }
  const fields = Object.values(entry.input).map((field) => z.globalRegistry.get(field)?.description ?? '')
  return [entry.description, ...fields]
}

describe('what an agent reads about runtimes', () => {
  it('names no runtime or model by a fixed list where it starts or moves an agent', () => {
    const texts = STARTS.flatMap(textsOf)
    expect(texts.filter((text) => text.includes('get_security_settings lists'))).toHaveLength(2)
    const stale = [...Object.values(RUNTIME_NAMES), 'codex', 'opus']
    expect(texts.filter((text) => stale.some((word) => text.includes(word)))).toEqual([])
  })

  it('lists the Gemini models the proof offers to an agent at Self', async () => {
    const task = await selfAgent()
    const read = (await sessionTools(task)).find((tool) => tool.name === 'get_security_settings')
    expect(read).toBeDefined()
    if (read === undefined) {
      return
    }
    const result = await callSetiTool(read, task.id, {})
    expect(result.isError).toBeUndefined()
    const answer = JSON.parse(result.content[0]?.text ?? '{}') as { runtimes: { runtime: string; models: string[] }[] }
    expect(answer.runtimes).toContainEqual({ runtime: 'gemini', models: ['gemini-4-neon'] })
    expect(answer.runtimes.find((offer) => offer.runtime === 'claude')?.models).toEqual(['opus'])
  })

  it("says a runtime cannot start without the user's program path or its output", async () => {
    const task = await selfAgent()
    const read = (await sessionTools(task)).find((tool) => tool.name === 'get_security_settings')
    if (read === undefined) {
      throw new Error('no get_security_settings')
    }
    const program = '/home/someone/private/bin/codex'
    await codexSettings.set({ ...CODEX_SETTINGS_DEFAULTS, enabled: true, program })
    try {
      const text = (await callSetiTool(read, task.id, {})).content[0]?.text ?? '{}'
      expect((JSON.parse(text) as { runtimes_failing: string[] }).runtimes_failing).toEqual([
        'Codex cannot start: the program the user named cannot be used; only the user fixes it in Settings, Runtimes.',
      ])
      expect(text).not.toContain(program)
    } finally {
      await codexSettings.set(CODEX_SETTINGS_DEFAULTS)
    }
  })

  it('tells an agent at Self it may start workers on any offered model when a task splits well', async () => {
    const task = await selfAgent()
    const context = await setiToolsContext(task.id)
    expect(context).toContain('You may start workers, on any runtime and model Seti offers, when a task splits')
    expect(context).toContain('you manage only the workers you started')
    expect(context).not.toMatch(/claude|codex|gemini|opus|haiku|sonnet/i)
  })
})
