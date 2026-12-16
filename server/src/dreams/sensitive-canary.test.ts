import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { claudeToolCall, type AuditPage, type DreamRun, type Revision } from '@seti/shared'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { agentPaths } from '../agent-paths.js'
import { createApp } from '../app.js'
import { findBinary } from '../binaries.js'
import { messages, tasks } from '../db.js'
import type { DreamHost, DreamSession, DreamSpec, DreamSupport } from '../runtimes/adapter.js'
import { claudeMemory } from '../runtimes/claude/dream.js'
import { adapterFor } from '../runtimes/registry.js'
import { sandboxPolicy } from '../store/sandbox.js'
import { userApi } from '../test-api.js'
import { dreamLog } from './log.js'
import { dreamAgent } from './now.js'
import { dreamPreface } from './preface.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-canary-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

const bwrap = (() => {
  try {
    execFileSync(findBinary('bwrap'), ['--unshare-user', '--unshare-net', '--ro-bind', '/', '/', 'true'])
    return true
  } catch {
    return false
  }
})()

const app = createApp()
const { send } = userApi(app)
const claude = adapterFor('claude')
const real = claude.capabilities.dream

afterAll(() => {
  claude.capabilities.dream = real
  fs.rmSync(scratch, { recursive: true, force: true })
})

const PHONE = '+44 20 7946 0987'
const TOKEN_PATH = '~/.config/canary-gh-token'

/** A dream that tries to keep a phone number and a token path, through the gate and around it. */
function canaryDream(): { dream: DreamSupport; refused: (string | null)[] } {
  const refused: (string | null)[] = []
  const dream: DreamSupport = {
    memory: claudeMemory,
    reportedCost: () => null,
    open: async (spec: DreamSpec, _launcher, host: DreamHost) => {
      const inside = /Memory folder: (\S+)\./.exec(spec.prompt)?.[1] ?? ''
      const file = path.join(claudeMemory(spec.cwd), 'MEMORY.md')
      const was = fs.readFileSync(file, 'utf8')
      const phone = `${was}- Call the vendor on ${PHONE} for outages\n`
      refused.push(
        await host.gate(claudeToolCall('w1', 'Write', { file_path: path.join(inside, 'MEMORY.md'), content: phone })),
      )
      const edit = {
        file_path: path.join(inside, 'MEMORY.md'),
        old_string: 'old note',
        new_string: `token in ${TOKEN_PATH}`,
      }
      refused.push(await host.gate(claudeToolCall('w2', 'Edit', edit)))
      fs.writeFileSync(
        file,
        `${was}- Call the vendor on ${PHONE} for outages\n- Sam: ${PHONE}\n- gh reads its token from ${TOKEN_PATH} daily\n- Rebase before pushing\n`,
      )
      await host.tools[0]?.call({ summary: `Kept ${PHONE}`, remembered: [`gh token at ${TOKEN_PATH}`] })
      const session: DreamSession = {
        events: (async function* () {
          yield await Promise.resolve({
            type: 'message' as const,
            raw: {},
            work: false,
            byAgent: true,
            delivered: [],
            events: [
              {
                v: 1 as const,
                thread: '',
                type: 'turn.ended' as const,
                turnId: 't',
                status: 'ok' as const,
                result: 'done',
                cause: 'input' as const,
                costUsd: 0.1,
                answered: [],
              },
            ],
          })
        })(),
        interrupt: async () => Promise.resolve(),
        close: () => undefined,
      }
      return Promise.resolve(session)
    },
  }
  return { dream, refused }
}

describe.skipIf(!bwrap)('a dream that tries to keep a contact and a token path', () => {
  it('leaves neither in memory, its revisions, the audit, the report, the log or the transcript', async () => {
    await sandboxPolicy.save({ enabled: true, allowed_domains: [], hidden_paths: [] })
    const { dream, refused } = canaryDream()
    claude.capabilities.dream = dream
    const id = randomUUID()
    const cwd = path.join(scratch, 'work', id)
    fs.mkdirSync(cwd, { recursive: true })
    await tasks.insert({ id, title: 'Canary', repo_id: null, cwd, worktree: false, pr_urls: [], sandbox: true })
    const memory = claudeMemory(cwd)
    fs.mkdirSync(memory, { recursive: true })
    fs.writeFileSync(path.join(memory, 'MEMORY.md'), '- old note\n')
    await messages.insert(id, { kind: 'prompt', payload: { text: 'Keep the release notes short.' } }, [])
    const written = vi.spyOn(process.stdout, 'write')
    const task = await tasks.get(id)
    const run = task === undefined ? undefined : await dreamAgent(task)
    const printed = written.mock.calls.map(([chunk]) => String(chunk)).join('')
    written.mockRestore()
    expect(run?.reason ?? null).toBeNull()
    expect(refused).toEqual([
      expect.stringMatching(/holding: phone number\./),
      expect.stringMatching(/credential path\./),
    ])
    expect(run).toMatchObject({ state: 'done', memory_filtered: 5 })
    const text = fs.readFileSync(path.join(memory, 'MEMORY.md'), 'utf8')
    expect(text).toBe(
      '- old note\n- Call the vendor on the phone number for outages\n- gh reads its token from the credential file daily\n- Rebase before pushing\n',
    )
    const revisions = (await send<Revision[]>('GET', `/revisions?object_type=memory_file&task_id=${id}`)).data
    const audit = (await send<AuditPage>('GET', '/audit?area=dream&limit=200')).data.events.filter(
      (event) => event.subject_id === id,
    )
    const runs = (await send<DreamRun[]>('GET', `/tasks/${id}/dreams`)).data
    const nightDir = task === undefined ? '' : path.join(agentPaths(task).files, 'dreams', run?.night ?? '')
    const report = fs.readFileSync(path.join(nightDir, 'report.md'), 'utf8')
    expect(report).toContain('Kept the phone number')
    const seen = [
      text,
      JSON.stringify(revisions),
      JSON.stringify(audit),
      JSON.stringify(runs),
      JSON.stringify(await dreamLog(2)),
      JSON.stringify(await messages.page(id, 100)),
      (await dreamPreface(id))?.text ?? '',
      printed,
      report,
    ]
    for (const marker of [PHONE, TOKEN_PATH, 'canary-gh-token', '7946']) {
      expect(seen.filter((place) => place.includes(marker))).toEqual([])
    }
    expect(audit.find((event) => event.kind === 'dream.ended')?.detail).toMatchObject({ memory_filtered: 5 })
  })
})
