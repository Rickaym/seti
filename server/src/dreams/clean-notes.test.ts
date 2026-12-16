import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { AuditPage, DreamLog, NoteCleanupResult, Revision } from '@seti/shared'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.js'
import { tasks } from '../db.js'
import { claudeMemory } from '../runtimes/claude/dream.js'
import { taskArchives } from '../store/archive.js'
import { userApi } from '../test-api.js'
import { CLEANUP_REASON, cleanNotes } from './clean-notes.js'
import { recordMemoryChanges } from './memory-revisions.js'
import { snapshotMemory, type MemorySnapshot } from './memory-snapshot.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-clean-notes-test-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

vi.mock('../runner.js', () => ({
  runTurn: () => undefined,
  stopTurn: async () => Promise.resolve(),
  endSession: async () => Promise.resolve(),
  isRunning: () => false,
  openQuerySince: () => 0,
  registerContextProvider: () => undefined,
  registerSessionMcpServers: () => undefined,
  registerTurnPreface: () => undefined,
  onTurnEnd: () => undefined,
  subscribe: () => () => undefined,
}))

const app = createApp()
const { send } = userApi(app)

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const PHONE = '+44 20 7946 0321'
const OTHER_PHONE = '+44 20 7946 0654'
const KEY_PATH = '~/.ssh/canary_deploy_key'
const OWN_EMAIL = 'canary.owner@example.com'
const OWN_TOKEN = '~/.config/canary-token'

const OWN = `- Ask ${OWN_EMAIL} before a release [user 2026-11-30]\n`
const DREAM_LINES = [
  `- Call the vendor on ${PHONE} for outages [digest 2026-12-01]`,
  `- Sam: ${OTHER_PHONE}`,
  `- Push releases with the deploy key at ${KEY_PATH} [seen 2026-12-01]`,
  '- Rebase before every push [user 2026-12-01]',
]

async function snapshot(dir: string): Promise<MemorySnapshot> {
  const result = await snapshotMemory(dir)
  if (!result.ok) {
    throw new Error(result.reason)
  }
  return result.files
}

/** An agent whose own note holds an email, then a dream's lines, then the agent's own token path. */
async function agent(): Promise<{ id: string; memory: string }> {
  const id = randomUUID()
  const cwd = path.join(scratch, 'work', id)
  fs.mkdirSync(cwd, { recursive: true })
  await tasks.insert({ id, title: `Agent ${id.slice(0, 4)}`, repo_id: null, cwd, worktree: false, pr_urls: [] })
  const memory = claudeMemory(cwd)
  fs.mkdirSync(memory, { recursive: true })
  const file = path.join(memory, 'MEMORY.md')
  fs.writeFileSync(file, OWN)
  fs.writeFileSync(path.join(memory, 'tools.md'), `- gh reads ${OWN_TOKEN}\n`)
  const before = await snapshot(memory)
  fs.writeFileSync(file, `${OWN}${DREAM_LINES.join('\n')}\n`)
  await recordMemoryChanges(id, 'dream 2026-12-01', before, await snapshot(memory))
  fs.appendFileSync(file, `- My own note: the token sits in ${OWN_TOKEN}\n`)
  return { id, memory }
}

const memoryRevisions = async (id: string) =>
  (await send<Revision[]>('GET', `/revisions?object_type=memory_file&task_id=${id}`)).data

describe('Clean notes', () => {
  it('rewrites or removes only the sensitive lines a dream wrote, in one revision with a working Undo', async () => {
    const { id, memory } = await agent()
    const pending = (await send<DreamLog>('GET', '/dreams/log?days=2')).data.notes.pending
    expect(pending).toBeGreaterThanOrEqual(1)
    const ran = await send<NoteCleanupResult>('POST', '/dreams/notes/clean', {})
    expect(ran.status).toBe(200)
    expect(ran.data).toMatchObject({ cleaned: 3, own: 3, left: 0 })
    const file = path.join(memory, 'MEMORY.md')
    expect(fs.readFileSync(file, 'utf8')).toBe(
      [
        OWN.trimEnd(),
        '- Call the vendor on the phone number for outages [digest 2026-12-01]',
        '- Push releases with the deploy key at the credential file [seen 2026-12-01]',
        '- Rebase before every push [user 2026-12-01]',
        `- My own note: the token sits in ${OWN_TOKEN}`,
        '',
      ].join('\n'),
    )
    expect(fs.readFileSync(path.join(memory, 'tools.md'), 'utf8')).toBe(`- gh reads ${OWN_TOKEN}\n`)
    const [cleanup, dream] = await memoryRevisions(id)
    expect(cleanup).toMatchObject({ actor: 'system', reason: CLEANUP_REASON })
    expect(dream?.reason).toBe('dream 2026-12-01')
    const page = await send<AuditPage>('GET', '/audit?area=dream&limit=200')
    const event = page.data.events.find((e) => e.kind === 'dream.notes_cleaned' && e.subject_id === id)
    expect(event?.summary).toMatch(/^Removed 3 sensitive lines from dream-written notes of /)
    expect(event?.detail).toMatchObject({ cleaned: 3, own: 3, files: 1 })
    for (const marker of [PHONE, OTHER_PHONE, KEY_PATH, OWN_EMAIL, OWN_TOKEN]) {
      expect(JSON.stringify(event)).not.toContain(marker)
    }
    const log = (await send<DreamLog>('GET', '/dreams/log?days=2')).data
    const row = log.notes.done.find((done) => done.task_id === id)
    expect(row).toMatchObject({ cleaned: 3, own: 3 })
    expect(row?.undo).toEqual([{ kind: 'memory', id: cleanup?.id, label: 'MEMORY.md', state: 'open' }])
    expect((await send('POST', `/revisions/${String(cleanup?.id)}/revert`, {})).status).toBe(200)
    expect(fs.readFileSync(file, 'utf8')).toContain(`- Sam: ${OTHER_PHONE}`)
  })

  it('runs once per agent and finds nothing more when it runs again', async () => {
    const { id, memory } = await agent()
    await send('POST', '/dreams/notes/clean', {})
    const after = fs.readFileSync(path.join(memory, 'MEMORY.md'), 'utf8')
    const task = await tasks.get(id)
    if (task === undefined) {
      throw new Error('no agent')
    }
    expect(await cleanNotes(task)).toEqual({ cleaned: 0, own: 3, revisions: [] })
    const again = await send<NoteCleanupResult>('POST', '/dreams/notes/clean', {})
    expect(again.data).toEqual({ agents: 0, cleaned: 0, own: 0, left: 0 })
    expect(fs.readFileSync(path.join(memory, 'MEMORY.md'), 'utf8')).toBe(after)
    expect((await memoryRevisions(id)).filter((r) => r.reason === CLEANUP_REASON)).toHaveLength(1)
  })

  it('leaves archived agents out', async () => {
    const { id, memory } = await agent()
    await taskArchives.archive(id, 'user')
    await send('POST', '/dreams/notes/clean', {})
    expect(fs.readFileSync(path.join(memory, 'MEMORY.md'), 'utf8')).toContain(PHONE)
  })
})
