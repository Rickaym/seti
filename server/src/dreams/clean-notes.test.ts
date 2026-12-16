import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { AuditPage, DreamLog, NoteCleanupResult, Revision } from '@seti/shared'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { asAgent } from '../access.js'
import { createApp } from '../app.js'
import { tasks } from '../db.js'
import { claudeMemory } from '../runtimes/claude/dream.js'
import { taskArchives } from '../store/archive.js'
import { memoryCleanups } from '../store/memory-cleanups.js'
import { revisions } from '../store/revisions.js'
import { userApi } from '../test-api.js'
import { CLEANUP_REASON, cleanAllNotes } from './clean-notes.js'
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

/** A new agent with a memory folder and the given files in it. */
async function newAgent(files: Record<string, string>): Promise<{ id: string; memory: string }> {
  const id = randomUUID()
  const cwd = path.join(scratch, 'work', id)
  fs.mkdirSync(cwd, { recursive: true })
  await tasks.insert({ id, title: `Agent ${id.slice(0, 4)}`, repo_id: null, cwd, worktree: false, pr_urls: [] })
  const memory = claudeMemory(cwd)
  fs.mkdirSync(memory, { recursive: true })
  for (const [name, text] of Object.entries(files)) {
    fs.writeFileSync(path.join(memory, name), text)
  }
  return { id, memory }
}

/** Changes memory files as a dream would and records the change as its revisions. */
async function dream(id: string, memory: string, files: Record<string, string>, night = '2026-12-01') {
  const before = await snapshot(memory)
  for (const [name, text] of Object.entries(files)) {
    fs.writeFileSync(path.join(memory, name), text)
  }
  await recordMemoryChanges(id, `dream ${night}`, before, await snapshot(memory))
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

const clean = async () => (await send<NoteCleanupResult>('POST', '/dreams/notes/clean', {})).data

describe('Clean notes', () => {
  it('takes out only the values a dream brought, with an Undo that brings back no value', async () => {
    const { id, memory } = await agent()
    expect((await send<DreamLog>('GET', '/dreams/log?days=2')).data.notes.pending).toBeGreaterThanOrEqual(1)
    expect(await clean()).toMatchObject({ cleaned: 3, own: 3, left: 0 })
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
    const [cleanup, dreamt] = await memoryRevisions(id)
    expect(cleanup).toMatchObject({ actor: 'system', reason: CLEANUP_REASON })
    const page = await send<AuditPage>('GET', '/audit?area=dream&limit=200')
    const event = page.data.events.find((e) => e.kind === 'dream.notes_cleaned' && e.subject_id === id)
    expect(event?.summary).toMatch(/^Removed 3 sensitive lines from dream-written notes of /)
    expect(event?.detail).toMatchObject({ cleaned: 3, own: 3, files: 1, scrubbed: 1 })
    const log = (await send<DreamLog>('GET', '/dreams/log?days=2')).data
    const row = log.notes.done.find((done) => done.task_id === id)
    expect(row).toMatchObject({ cleaned: 3, own: 3 })
    expect(row?.undo).toEqual([{ kind: 'memory', id: cleanup?.id, label: 'MEMORY.md', state: 'open' }])
    const stored = JSON.stringify(await memoryRevisions(id))
    for (const marker of [PHONE, OTHER_PHONE, KEY_PATH]) {
      expect(stored).not.toContain(marker)
      expect(JSON.stringify(event)).not.toContain(marker)
    }
    expect(stored).toContain(OWN_EMAIL)
    expect(dreamt?.after).toMatchObject({ redacted: true })
    expect((await send('POST', `/revisions/${String(dreamt?.id)}/revert`, {})).status).toBe(409)
    expect((await send('POST', `/revisions/${String(cleanup?.id)}/revert`, {})).status).toBe(200)
    const undone = fs.readFileSync(file, 'utf8')
    expect(undone).toContain('- Sam: the phone number')
    expect(undone).not.toContain(OTHER_PHONE)
  })

  it('leaves a value the user wrote when a dream moves, re-tags or merges it', async () => {
    const vendor = '+90 533 444 55 66'
    const { id, memory } = await newAgent({ 'MEMORY.md': `- Ahmet (vendor): ${vendor}\n- ops: ${OWN_EMAIL}\n` })
    await dream(id, memory, {
      'MEMORY.md': '- Vendors are in contacts.md\n',
      'contacts.md': `- Ahmet, our vendor: ${vendor} or ${OWN_EMAIL} [user 2026-11-30]\n- Sam: ${OTHER_PHONE}\n`,
    })
    expect(await clean()).toMatchObject({ cleaned: 1, own: 1 })
    expect(fs.readFileSync(path.join(memory, 'contacts.md'), 'utf8')).toBe(
      `- Ahmet, our vendor: ${vendor} or ${OWN_EMAIL} [user 2026-11-30]\n`,
    )
  })

  it('leaves a value the agent wrote again after the dream, which no revision records', async () => {
    const own = '- Releases go out on Tuesdays\n'
    const { id, memory } = await newAgent({ 'MEMORY.md': own })
    await dream(id, memory, { 'MEMORY.md': `${own}- Call the vendor on ${PHONE} for outages\n` })
    fs.writeFileSync(path.join(memory, 'vendors.md'), `- Vendor desk: ${PHONE}\n`)
    expect(await clean()).toMatchObject({ cleaned: 0 })
    expect(fs.readFileSync(path.join(memory, 'vendors.md'), 'utf8')).toContain(PHONE)
    expect(fs.readFileSync(path.join(memory, 'MEMORY.md'), 'utf8')).toContain(PHONE)
  })

  it('counts a file where it only named values, which leaves nothing to undo', async () => {
    const own = '- Releases go out on Tuesdays\n'
    const { id, memory } = await newAgent({ 'MEMORY.md': own })
    await dream(id, memory, { 'MEMORY.md': `${own}- Call the vendor on ${PHONE} for outages\n` })
    expect(await clean()).toMatchObject({ cleaned: 1 })
    expect(fs.readFileSync(path.join(memory, 'MEMORY.md'), 'utf8')).toBe(
      `${own}- Call the vendor on the phone number for outages\n`,
    )
    const row = (await send<DreamLog>('GET', '/dreams/log?days=2')).data.notes.done.find((d) => d.task_id === id)
    expect(row).toMatchObject({ cleaned: 1, undo: [] })
    expect(JSON.stringify(await memoryRevisions(id))).not.toContain(PHONE)
  })

  it('runs once per agent, and a second press while one runs shares its result', async () => {
    const { id, memory } = await agent()
    const [first, second] = await Promise.all([clean(), clean()])
    expect(second).toEqual(first)
    const after = fs.readFileSync(path.join(memory, 'MEMORY.md'), 'utf8')
    expect(await clean()).toEqual({ agents: 0, cleaned: 0, own: 0, left: 0 })
    expect(fs.readFileSync(path.join(memory, 'MEMORY.md'), 'utf8')).toBe(after)
    expect((await memoryRevisions(id)).filter((r) => r.reason === CLEANUP_REASON)).toHaveLength(1)
  })

  it('audits what a run that fails partway did, and the next press finishes it', async () => {
    const { id } = await agent()
    const fail = vi.spyOn(revisions, 'rewriteStates').mockRejectedValue(new Error('disk gone'))
    const errors = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    expect((await clean()).left).toBeGreaterThanOrEqual(1)
    fail.mockRestore()
    errors.mockRestore()
    const events = async () =>
      (await send<AuditPage>('GET', '/audit?area=dream&limit=200')).data.events.filter(
        (e) => e.kind === 'dream.notes_cleaned' && e.subject_id === id,
      )
    expect((await events())[0]?.detail).toMatchObject({ cleaned: 3, files: 1, complete: false })
    expect(JSON.stringify(await memoryRevisions(id))).toContain(PHONE)
    await clean()
    expect((await events())[0]?.detail).toMatchObject({ cleaned: 0, scrubbed: 1 })
    expect(JSON.stringify(await memoryRevisions(id))).not.toContain(PHONE)
    const row = (await send<DreamLog>('GET', '/dreams/log?days=2')).data.notes.done.find((d) => d.task_id === id)
    expect(row?.cleaned).toBe(3)
  })

  it("scrubs all of history or none, so an interrupted scrub cannot turn a value into the user's", async () => {
    const own = '- Releases go out on Tuesdays\n'
    const { id, memory } = await newAgent({ 'MEMORY.md': own })
    await dream(id, memory, { 'MEMORY.md': `${own}- Call the vendor on ${PHONE} for outages\n` })
    const later = `${own}- Call the vendor on ${PHONE} for outages\n- Tag releases from main\n`
    await dream(id, memory, { 'MEMORY.md': later }, '2026-12-02')
    const [second] = await memoryRevisions(id)
    const real = revisions.rewriteStates.bind(revisions)
    const fail = vi.spyOn(revisions, 'rewriteStates').mockImplementation(async (revision, ...rest) => {
      if (revision === second?.id) {
        throw new Error('restarted')
      }
      return real(revision, ...rest)
    })
    const errors = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    await clean()
    fail.mockRestore()
    errors.mockRestore()
    const history = await memoryRevisions(id)
    expect(history.filter((r) => JSON.stringify(r.after).includes(PHONE))).toHaveLength(2)
    expect(await clean()).toMatchObject({ agents: 1, cleaned: 0 })
    expect(JSON.stringify(await memoryRevisions(id))).not.toContain(PHONE)
    expect(fs.readFileSync(path.join(memory, 'MEMORY.md'), 'utf8')).not.toContain(PHONE)
    const row = (await send<DreamLog>('GET', '/dreams/log?days=2')).data.notes.done.find((d) => d.task_id === id)
    expect(row).toMatchObject({ cleaned: 1, own: 0 })
  })

  it('audits a run before it writes notes, so a crash partway leaves no write unaudited', async () => {
    const { id, memory } = await agent()
    const audited = async () =>
      (await send<AuditPage>('GET', '/audit?area=dream&limit=200')).data.events.filter(
        (e) => e.kind === 'dream.notes_cleaning' && e.subject_id === id,
      )
    const seen: { events: number; written: boolean; pending: boolean }[] = []
    const insert = revisions.insert.bind(revisions)
    const spy = vi.spyOn(revisions, 'insert').mockImplementation(async (row) => {
      if (row.reason === CLEANUP_REASON) {
        seen.push({
          events: (await audited()).length,
          written: !fs.readFileSync(path.join(memory, 'MEMORY.md'), 'utf8').includes(PHONE),
          pending: (await memoryCleanups.pending()).includes(id),
        })
      }
      return insert(row)
    })
    await clean()
    spy.mockRestore()
    expect(seen).toEqual([{ events: 1, written: true, pending: true }])
    expect((await audited())[0]?.detail).toMatchObject({ lines: 3, files: 1 })
    expect(JSON.stringify(await audited())).not.toContain(PHONE)
  })

  it('leaves archived agents out and refuses agents', async () => {
    const { id, memory } = await agent()
    await taskArchives.archive(id, 'user')
    await clean()
    expect(fs.readFileSync(path.join(memory, 'MEMORY.md'), 'utf8')).toContain(PHONE)
    const task = await tasks.get(id)
    if (task === undefined) {
      throw new Error('no agent')
    }
    await expect(asAgent({ ...task, seti_control: 'full' }, cleanAllNotes)).rejects.toThrow(/Agents cannot clean/)
  })
})
