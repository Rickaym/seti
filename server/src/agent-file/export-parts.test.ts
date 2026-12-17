import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import zlib from 'node:zlib'
import type { AgentFileManifest, Task } from '@seti/shared'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.js'
import { CLAUDE_HOME } from '../config.js'
import { messages, tasks } from '../db.js'
import { projectSlug } from '../sandbox-mounts.js'
import { userApi } from '../test-api.js'
import { stageUpload } from '../uploads.js'
import { exportAgent, exportDeps, type ExportDeps } from './export.js'
import { EXPORT_LIMITS } from './transcript-scan.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-export-parts-test-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  process.env.CLAUDE_CONFIG_DIR = nodePath.join(root, 'claude')
  return root
})

afterEach(() => {
  vi.restoreAllMocks()
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const api = userApi(createApp())
const KB = 1024
const COMPACTED_AT = '2026-12-01T12:00:00.000Z'

type Line = Record<string, unknown>

/** Lines of one conversation, chained, from `at` minutes past 09:00 on. */
function turns(prefix: string, count: number, parent: string | null, filler = 0): Line[] {
  const lines: Line[] = []
  let above = parent
  for (let i = 0; i < count; i++) {
    const uuid = `${prefix}${String(i)}`
    const role = i % 2 === 0 ? 'user' : 'assistant'
    const text = `${prefix} message ${String(i)} ${'x'.repeat(filler)}`
    const content = role === 'user' ? text : [{ type: 'text', text }]
    const timestamp = new Date(Date.UTC(2026, 11, 1, 9, 0, i)).toISOString()
    lines.push({ type: role, uuid, parentUuid: above, timestamp, message: { role, content } })
    above = uuid
  }
  return lines
}

const boundary = (parent: string, summary = 'Summary of the work before the compaction'): Line[] => [
  {
    type: 'system',
    subtype: 'compact_boundary',
    uuid: 'b0',
    parentUuid: null,
    logicalParentUuid: parent,
    timestamp: COMPACTED_AT,
    content: 'Conversation compacted',
  },
  {
    type: 'user',
    uuid: 's0',
    parentUuid: 'b0',
    timestamp: COMPACTED_AT,
    isCompactSummary: true,
    isVisibleInTranscriptOnly: true,
    message: { role: 'user', content: summary },
  },
]

async function agent(lines: readonly (Line | string)[]): Promise<Task> {
  const id = randomUUID()
  const sessionId = randomUUID()
  const cwd = path.join(scratch, 'work', id)
  fs.mkdirSync(cwd, { recursive: true })
  const dir = path.join(CLAUDE_HOME, 'projects', projectSlug(cwd))
  fs.mkdirSync(dir, { recursive: true })
  const text = lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n')
  fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`), `${text}\n`)
  const row = { id, title: 'Long agent', repo_id: null, cwd, worktree: false, pr_urls: [] }
  await tasks.insertImported({ ...row, session_id: sessionId, source_session_id: null }, [])
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

const deps = (limits: Partial<ExportDeps['limits']> = {}): ExportDeps => ({
  ...exportDeps,
  repos: async () => Promise.resolve([]),
  limits: { ...EXPORT_LIMITS, ...limits },
})

function unpacked(body: Buffer): { manifest: AgentFileManifest; lines: Line[] } {
  const [head = '', ...rest] = zlib.gunzipSync(body).toString('utf8').trimEnd().split('\n')
  return { manifest: JSON.parse(head) as AgentFileManifest, lines: rest.map((line) => JSON.parse(line) as Line) }
}

const refusal = async (task: Task, use: ExportDeps) =>
  exportAgent(task, use).then(
    () => null,
    (e: unknown) => ({ status: (e as { status?: number }).status, message: (e as Error).message }),
  )

describe('exporting a long conversation', () => {
  it('keeps the whole conversation while it fits', async () => {
    const task = await agent([...turns('a', 6, null), ...boundary('a5'), ...turns('c', 4, 's0')])
    const file = await exportAgent(task, deps())
    expect(file.part).toBe('whole')
    const { manifest, lines } = unpacked(file.body)
    expect(manifest).toMatchObject({ version: 2, part: 'whole', since: null })
    expect(lines).toHaveLength(12)
  })

  it('exports from the last compaction when the whole does not fit, and it imports again', async () => {
    const task = await agent([...turns('a', 400, null, 200), ...boundary('a399'), ...turns('c', 6, 's0')])
    const file = await exportAgent(task, deps({ keptBytes: 32 * KB }))
    const { manifest, lines } = unpacked(file.body)
    expect(manifest).toMatchObject({ part: 'since_compaction', since: COMPACTED_AT })
    expect(lines.map((line) => line.uuid)).toEqual(['b0', 's0', 'c0', 'c1', 'c2', 'c3', 'c4', 'c5'])
    expect(lines[0]).toMatchObject({ parentUuid: null, logicalParentUuid: null })

    const upload = await stageUpload(new Blob([new Uint8Array(file.body)]).stream(), { name: 'long.seti-agent.gz' })
    const loaded = await api.sendOk<Task>('POST', '/sessions/import-file', { upload_id: upload.id })
    const chat = (await messages.firstAfter(loaded.id, 0, 100)).map((row) => JSON.stringify(row.payload))
    expect(chat[0]).toContain(`with its conversation since its compaction at ${COMPACTED_AT}`)
    expect(chat.join('\n')).toContain('Summary of the work before the compaction')
    expect(chat.join('\n')).toContain('c message 5')
    expect(chat.join('\n')).not.toContain('a message 1 ')
  })

  it('says compacting helps when there is no compaction, and again when the part since is too long', async () => {
    const plain = await agent(turns('a', 400, null, 200))
    expect(await refusal(plain, deps({ keptBytes: 32 * KB }))).toEqual({
      status: 413,
      message: expect.stringContaining('has no compaction to start from. Compact it, then export again') as unknown,
    })
    const long = await agent([...turns('a', 4, null), ...boundary('a3'), ...turns('c', 400, 's0', 200)])
    expect(await refusal(long, deps({ keptBytes: 32 * KB }))).toEqual({
      status: 413,
      message: expect.stringContaining('since its last compaction is still too long') as unknown,
    })
  })

  it('skips a huge line before the compaction, and refuses one inside the part it exports', async () => {
    const huge = JSON.stringify({ type: 'progress', uuid: 'p0', parentUuid: 'a1', data: 'x'.repeat(256 * KB) })
    const before = await agent([...turns('a', 2, null), huge, ...boundary('a1'), ...turns('c', 2, 's0')])
    const file = await exportAgent(before, deps({ lineBytes: 64 * KB }))
    expect(unpacked(file.body).manifest.part).toBe('since_compaction')
    const after = await agent([...turns('a', 2, null), ...boundary('a1'), huge, ...turns('c', 2, 's0')])
    expect(await refusal(after, deps({ lineBytes: 64 * KB }))).toEqual({
      status: 409,
      message: expect.stringMatching(
        /^Line 5 of this agent's transcript is a message Seti cannot carry: it is over/,
      ) as unknown,
    })
  })

  it('scans a large transcript without holding the event loop for long', async () => {
    const lines: Line[] = [...turns('a', 6_000, null, 2_000), ...boundary('a5999'), ...turns('c', 10, 's0')]
    const task = await agent(lines)
    const delay = monitorEventLoopDelay({ resolution: 10 })
    delay.enable()
    const file = await exportAgent(task, deps({ keptBytes: 64 * KB }))
    delay.disable()
    expect(file.part).toBe('since_compaction')
    expect(delay.max / 1e6).toBeLessThan(500)
  })

  it('skips a huge record outside the chain anywhere, since it opens with its type', async () => {
    const snapshot = JSON.stringify({ type: 'file-history-snapshot', messageId: 'c0', snapshot: 'x'.repeat(256 * KB) })
    const task = await agent([...turns('a', 2, null), ...boundary('a1'), snapshot, ...turns('c', 2, 's0')])
    const file = await exportAgent(task, deps({ lineBytes: 64 * KB }))
    expect(unpacked(file.body).manifest.part).toBe('whole')
  })

  it('ends the file at the last finished reply, and refuses when there is none', async () => {
    const call = { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }
    const open = [
      {
        type: 'user',
        uuid: 'u9',
        parentUuid: 'a3',
        timestamp: '2026-12-01T10:00:00.000Z',
        message: { role: 'user', content: 'More' },
      },
      {
        type: 'assistant',
        uuid: 'a9',
        parentUuid: 'u9',
        timestamp: '2026-12-01T10:00:01.000Z',
        message: { role: 'assistant', content: [call] },
      },
      {
        type: 'user',
        uuid: 'r9',
        parentUuid: 'a9',
        timestamp: '2026-12-01T10:00:02.000Z',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x' }] },
      },
    ]
    const task = await agent([...turns('a', 4, null), ...open])
    expect(unpacked((await exportAgent(task, deps())).body).lines.map((line) => line.uuid)).toEqual([
      'a0',
      'a1',
      'a2',
      'a3',
    ])
    const none = await agent([turns('a', 1, null)[0] ?? {}, ...open.slice(1)])
    expect(await refusal(none, deps())).toEqual({
      status: 409,
      message: 'This agent has no finished reply to export yet.',
    })
  })

  it('refuses an agent mid-turn, and runs one export at a time', async () => {
    const task = await agent(turns('a', 2, null))
    expect(await refusal({ ...task, status: 'running' }, deps())).toMatchObject({ status: 409 })
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const repos = vi.fn(async () => held.then(() => []))
    const first = exportAgent(task, { ...deps(), repos })
    await vi.waitFor(() => {
      expect(repos).toHaveBeenCalled()
    })
    expect(await refusal(task, deps())).toEqual({
      status: 409,
      message: 'An export of this agent is already running; wait for its file.',
    })
    const other = await agent(turns('b', 2, null))
    expect(await refusal(other, deps())).toEqual({
      status: 409,
      message: 'Seti is exporting another agent; export this one when that file is ready.',
    })
    release()
    expect((await first).part).toBe('whole')
    expect((await exportAgent(other, deps())).part).toBe('whole')
  })

  it('exports an agent right after it was compacted, ending at the summary, and it imports again', async () => {
    const command = (uuid: string, parent: string, content: string, meta = false) => ({
      type: 'user',
      uuid,
      parentUuid: parent,
      timestamp: COMPACTED_AT,
      ...(meta ? { isMeta: true } : {}),
      message: { role: 'user', content },
    })
    const quoted = 'Summary: the user ran <command-name>/review</command-name> and <bash-input>ls</bash-input>.'
    const compacted = [
      ...turns('a', 400, null, 200),
      ...boundary('a399', quoted),
      command('k0', 's0', '<command-name>/compact</command-name>\n<command-args></command-args>'),
      command('k1', 'k0', '<local-command-stdout>Compacted</local-command-stdout>'),
    ]
    const task = await agent(compacted)
    const file = await exportAgent(task, deps({ keptBytes: 32 * KB }))
    const { manifest, lines } = unpacked(file.body)
    expect(manifest).toMatchObject({ part: 'since_compaction', since: COMPACTED_AT })
    expect(lines.map((line) => line.uuid)).toEqual(['b0', 's0'])
    expect(lines[1]).toMatchObject({ message: { content: quoted } })

    const upload = await stageUpload(new Blob([new Uint8Array(file.body)]).stream(), { name: 'c.seti-agent.gz' })
    const loaded = await api.sendOk<Task>('POST', '/sessions/import-file', { upload_id: upload.id })
    const chat = (await messages.firstAfter(loaded.id, 0, 100)).map((row) => JSON.stringify(row.payload)).join('\n')
    expect(chat).toContain('the user ran <command-name>/review</command-name>')

    const open = [
      command('u5', 's0', 'Go on'),
      {
        type: 'assistant',
        uuid: 'a5',
        parentUuid: 'u5',
        timestamp: COMPACTED_AT,
        message: { role: 'assistant', content: [{ type: 'tool_use', id: 't5', name: 'Bash', input: {} }] },
      },
    ]
    const later = await agent([...turns('a', 400, null, 200), ...boundary('a399'), ...open])
    const trimmed = unpacked((await exportAgent(later, deps({ keptBytes: 32 * KB }))).body)
    expect(trimmed.lines.map((line) => line.uuid)).toEqual(['b0', 's0'])
  })

  it('refuses a part since a compaction that has no summary it can carry', async () => {
    const [mark] = boundary('a399')
    const hidden = { ...(boundary('a399')[1] ?? {}), isMeta: true }
    const bare = await agent([...turns('a', 400, null, 200), mark ?? {}, ...turns('c', 2, 'b0')])
    expect(await refusal(bare, deps({ keptBytes: 32 * KB }))).toEqual({
      status: 409,
      message: expect.stringContaining('last compaction left no summary Seti can carry') as unknown,
    })
    const masked = await agent([...turns('a', 400, null, 200), mark ?? {}, hidden, ...turns('c', 2, 's0')])
    expect(await refusal(masked, deps({ keptBytes: 32 * KB }))).toMatchObject({
      status: 409,
      message: expect.stringContaining('is a compaction summary the file cannot carry whole') as unknown,
    })
  })
})
