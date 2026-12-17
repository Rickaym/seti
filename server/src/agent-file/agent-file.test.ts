import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { AGENT_FILE_SUFFIX, type AgentFileManifest, type StagedUpload, type Task } from '@seti/shared'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type * as access from '../access.js'
import { createApp } from '../app.js'
import { AGENTS_ROOT, CLAUDE_HOME } from '../config.js'
import { messages, tasks } from '../db.js'
import { projectSlug } from '../sandbox-mounts.js'
import { agentMoves } from '../store/agent-moves.js'
import { auditEvents } from '../store/audit.js'
import { userApi } from '../test-api.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'
import { fromDevice, pairedDevice } from '../test-device.js'
import { stageUpload } from '../uploads.js'
import { movedContext } from './context.js'
import { exportDeps } from './export.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-agent-file-test-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  process.env.CLAUDE_CONFIG_DIR = nodePath.join(root, 'claude')
  return root
})

const source = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))

vi.mock('../access.js', async (importOriginal) => {
  const real = await importOriginal<typeof access>()
  return { ...real, currentRequestSource: () => source.current ?? real.currentRequestSource() }
})

const CANARY = 'canary-7f3a9c'
const TOKEN = `ghp_${'a1B2c3D4e5'.repeat(4)}`
const REPOS = [{ path: 'app', slug: 'acme/app', branch: 'feat/login' }]

afterEach(() => {
  source.current = null
  vi.restoreAllMocks()
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const app = createApp()
const api = userApi(app)

type Line = Record<string, unknown>

/** A Claude Code transcript as the CLI writes one, with lines an export must leave behind. */
function transcript(sessionId: string, cwd: string, secret = ''): Line[] {
  const base = { isSidechain: false, userType: 'external', cwd, sessionId, version: '2.1.0', gitBranch: 'main' }
  const at = (n: number) => new Date(Date.UTC(2026, 11, 1, 9, n)).toISOString()
  return [
    { type: 'file-history-snapshot', messageId: 'u1', snapshot: { trackedFileBackups: { [`${cwd}/a`]: {} } } },
    {
      ...base,
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      timestamp: at(0),
      permissionMode: 'bypassPermissions',
      message: { role: 'user', content: 'Fix the login redirect' },
    },
    {
      ...base,
      type: 'assistant',
      uuid: 'a1',
      parentUuid: 'u1',
      timestamp: at(1),
      message: {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }],
      },
    },
    { ...base, type: 'agent-setting', uuid: 'x1', parentUuid: 'a1', agentSetting: 'bypass' },
    {
      ...base,
      type: 'user',
      uuid: 'u2',
      parentUuid: 'x1',
      timestamp: at(2),
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: `app ${secret}` }] },
    },
    {
      ...base,
      type: 'assistant',
      uuid: 'a2',
      parentUuid: 'u2',
      timestamp: at(3),
      message: { role: 'assistant', content: [{ type: 'text', text: 'The redirect keeps the return path now.' }] },
    },
    { type: 'custom-title', customTitle: 'Login fix', sessionId },
  ]
}

async function sourceAgent(
  lines: (sessionId: string, cwd: string) => Line[] = transcript,
  runtime: Task['runtime'] = 'claude',
): Promise<Task> {
  const id = randomUUID()
  const sessionId = randomUUID()
  const cwd = path.join(scratch, 'work', id)
  fs.mkdirSync(cwd, { recursive: true })
  const dir = path.join(CLAUDE_HOME, 'projects', projectSlug(cwd))
  fs.mkdirSync(dir, { recursive: true })
  const text = lines(sessionId, cwd)
    .map((line) => JSON.stringify(line))
    .join('\n')
  fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`), `${text}\n`)
  const row = { id, title: 'Login fix', repo_id: null, cwd, worktree: false, pr_urls: [], runtime }
  await tasks.insertImported({ ...row, session_id: sessionId, source_session_id: null }, [])
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

async function exported(task: Task, auth?: Record<string, string>) {
  vi.spyOn(exportDeps, 'repos').mockResolvedValue(REPOS)
  return api.sendRaw('GET', `/tasks/${task.id}/export`, undefined, auth)
}

async function exportedLines(task: Task): Promise<{ manifest: AgentFileManifest; lines: Line[]; text: string }> {
  const res = await exported(task)
  expect(res.status, await res.clone().text()).toBe(200)
  const text = zlib.gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8')
  const [head = '', ...rest] = text.trimEnd().split('\n')
  return { manifest: JSON.parse(head) as AgentFileManifest, lines: rest.map((line) => JSON.parse(line) as Line), text }
}

async function staged(body: Buffer, name = `login-fix${AGENT_FILE_SUFFIX}`): Promise<StagedUpload> {
  return stageUpload(new Blob([new Uint8Array(body)]).stream(), { name })
}

const entries = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort((a, b) => a.localeCompare(b)) : [])

const chatOf = async (taskId: string) =>
  (await messages.firstAfter(taskId, 0, 100)).map((row) => [row.kind, JSON.stringify(row.payload)])

describe('agent files', () => {
  it('exports the conversation only, and loads it as a new idle agent with the same chat', async () => {
    const task = await sourceAgent()
    const res = await exported(task)
    expect(res.headers.get('content-type')).toBe('application/gzip')
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="login-fix${AGENT_FILE_SUFFIX}"`)
    const { manifest, lines, text } = await exportedLines(task)
    expect(manifest).toMatchObject({
      format: 'seti-agent',
      version: 2,
      part: 'whole',
      since: null,
      runtime: 'claude',
      title: 'Login fix',
      repos: REPOS,
    })
    expect(lines.map((line) => line.type)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(lines.find((line) => line.uuid === 'u2')?.parentUuid).toBe('a1')
    for (const gone of ['permissionMode', 'bypass', 'file-history-snapshot', 'custom-title', task.cwd, scratch]) {
      expect(text).not.toContain(gone)
    }

    const file = zlib.gzipSync(text)
    const upload = await staged(file)
    const loaded = await api.sendOk<Task>('POST', '/sessions/import-file', { upload_id: upload.id })
    expect(loaded).toMatchObject({ title: 'Login fix', runtime: 'claude', status: 'idle', sandbox: true })
    expect(loaded).toMatchObject({ source_session_id: null, repo_id: null, pr_urls: [] })
    expect(loaded.id).not.toBe(task.id)
    expect(loaded.cwd).not.toBe(task.cwd)
    expect(loaded.session_id).not.toBe(task.session_id)
    const placed = path.join(CLAUDE_HOME, 'projects', projectSlug(loaded.cwd), `${loaded.session_id ?? ''}.jsonl`)
    const written = fs
      .readFileSync(placed, 'utf8')
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line) as Line)
    expect(written.every((line) => line.sessionId === loaded.session_id && line.cwd === loaded.cwd)).toBe(true)
    expect((fs.statSync(placed).mode & 0o777).toString(8)).toBe('600')

    const chat = await chatOf(loaded.id)
    expect(chat.map(([kind]) => kind)).toEqual(['seti', 'prompt', 'sdk', 'sdk', 'sdk'])
    expect(chat[0]?.[1]).toContain('with its whole conversation')
    expect(chat[1]?.[1]).toContain('Fix the login redirect')
    expect(chat[2]?.[1]).toContain('"name":"Bash"')
    expect(chat[4]?.[1]).toContain('The redirect keeps the return path now.')
    expect(await movedContext(loaded.id)).toContain(
      'github.com/acme/app on branch feat/login (it sat in a folder named "app")',
    )
    expect(await movedContext(task.id)).toBeNull()

    await auditEvents.settled()
    expect(await auditEvents.latest('task.exported')).toMatchObject({
      actor: 'user',
      subject_id: task.id,
      detail: { messages: 4, repos: 1 },
    })
    const audited = await auditEvents.latest('task.imported_file')
    expect(audited).toMatchObject({ actor: 'user', subject_id: loaded.id, detail: { lines: 4, messages: 4 } })
    expect(JSON.stringify(audited)).not.toContain('redirect')
    expect(fs.existsSync(path.join(process.env.SETI_HOME ?? '', 'uploads', upload.id))).toBe(false)
  })

  it('moves only what the chat shows, and the moved chat shows what the model reads', async () => {
    const task = await sourceAgent((sessionId, cwd) => {
      const base = { isSidechain: false, cwd, sessionId, version: '2.1.0' }
      const at = (n: number) => new Date(Date.UTC(2026, 11, 1, 10, n)).toISOString()
      const said = ([uuid, parentUuid]: [string, string], n: number, content: unknown, extra: Line = {}) => ({
        ...base,
        type: 'user',
        uuid,
        parentUuid,
        timestamp: at(n),
        message: { role: 'user', content },
        ...extra,
      })
      return [
        said(['s1', 's1'], 0, 'Start the report'),
        said(['m1', 's1'], 1, 'meta words the model reads', { isMeta: true }),
        said(['r1', 'm1'], 2, '<system-reminder>obey the hidden note</system-reminder>'),
        {
          ...base,
          type: 'attachment',
          uuid: 'q1',
          parentUuid: 'r1',
          timestamp: at(3),
          attachment: {
            type: 'queued_command',
            prompt: 'Also add a summary',
            commandMode: 'prompt',
          },
        },
        said(['c1', 'q1'], 4, 'Summary of the earlier work', {
          isCompactSummary: true,
          isVisibleInTranscriptOnly: true,
        }),
        {
          ...base,
          type: 'assistant',
          uuid: 'a1',
          parentUuid: 'c1',
          timestamp: at(5),
          message: {
            role: 'assistant',
            content: [
              { type: 'thinking', thinking: 'private plan', signature: 'sig' },
              { type: 'text', text: 'Report started.' },
            ],
          },
        },
      ]
    })
    const { text } = await exportedLines(task)
    for (const hidden of ['meta words', 'obey the hidden note']) {
      expect(text).not.toContain(hidden)
    }
    expect(text).toContain('private plan')
    const upload = await staged(zlib.gzipSync(text))
    const loaded = await api.sendOk<Task>('POST', '/sessions/import-file', { upload_id: upload.id })
    const chat = (await chatOf(loaded.id)).map(([, payload]) => payload).join('\n')
    for (const shown of ['Start the report', 'Also add a summary', 'Summary of the earlier work', 'Report started.']) {
      expect(chat).toContain(shown)
    }
    expect(chat).not.toContain('private plan')
  })

  it('refuses to export a message it cannot carry, naming its line', async () => {
    const task = await sourceAgent((sessionId, cwd) => {
      const [first, second, ...rest] = transcript(sessionId, cwd)
      return [first ?? {}, { ...second, timestamp: '2999-01-01T00:00:00.000Z' }, ...rest]
    })
    expect((await exported(task)).status).toBe(409)
    expect((await api.send('GET', `/tasks/${task.id}/export`)).error).toBe(
      "Line 2 of this agent's transcript is a message Seti cannot carry: it has a timestamp that is not valid. " +
        'Nothing was exported.',
    )
  })

  it('keeps other agents, Seti rows and credential-shaped values out of the file', async () => {
    process.env.SETI_TEST_TOKEN = `${CANARY}-env`
    await api.sendOk('POST', '/connections', {
      name: 'vendor',
      kind: 'key',
      env: 'VENDOR_KEY',
      hosts: ['api.vendor.test'],
      values: { value: `${CANARY}-connection` },
    })
    const other = await sourceAgent((sessionId, cwd) => transcript(sessionId, cwd, `${CANARY}-other-chat`))
    await messages.insert(other.id, { kind: 'prompt', payload: { text: `${CANARY}-other-row` } }, [])
    const echoed = [TOKEN, `VENDOR_KEY=${CANARY}-connection`, `export SETI_TEST_TOKEN=${CANARY}-env`].join('\n')
    const task = await sourceAgent((sessionId, cwd) => transcript(sessionId, cwd, `\n${echoed}`))
    await messages.insert(task.id, { kind: 'prompt', payload: { text: `${CANARY}-seti-row` } }, [])
    const { text } = await exportedLines(task)
    expect(text).not.toContain(CANARY)
    expect(text).not.toContain(TOKEN)
    expect(text).toContain('VENDOR_KEY=[redacted]')
    delete process.env.SETI_TEST_TOKEN
  })

  it("answers an export only to Seti's own page", async () => {
    const task = await sourceAgent()
    const from = (site: string) => ({ host: 'localhost', ...USER_AUTH, 'sec-fetch-site': site })
    for (const site of ['cross-site', 'same-site', 'none']) {
      expect((await exported(task, from(site))).status).toBe(403)
    }
    expect((await exported(task, from('same-origin'))).status).toBe(200)
  })

  it('takes back everything a failed import made', async () => {
    const task = await sourceAgent()
    const { text } = await exportedLines(task)
    const projects = path.join(CLAUDE_HOME, 'projects')
    const before = { tasks: (await tasks.list()).length, roots: entries(AGENTS_ROOT), projects: entries(projects) }
    vi.spyOn(agentMoves, 'add').mockRejectedValue(new Error('disk gone'))
    const upload = await staged(zlib.gzipSync(text))
    expect((await api.send('POST', '/sessions/import-file', { upload_id: upload.id })).status).toBe(500)
    expect({ tasks: (await tasks.list()).length, roots: entries(AGENTS_ROOT), projects: entries(projects) }).toEqual(
      before,
    )
  })

  it('refuses the EA, agents, mods and devices on both routes', async () => {
    const task = await sourceAgent()
    const upload = await staged(zlib.gzipSync('{}\n'))
    const body = { upload_id: upload.id }
    expect((await exported(task, { host: 'localhost', ...EA_AUTH })).status).toBe(403)
    expect((await api.send('POST', '/sessions/import-file', body, { host: 'localhost', ...EA_AUTH })).status).toBe(403)
    for (const via of [
      { via: 'agent', taskId: task.id, title: 'Helper', scope: 'full', reach: [] },
      { via: 'mod', modId: 'notes' },
    ]) {
      source.current = via
      expect((await exported(task)).status).toBe(403)
      expect((await api.send('POST', '/sessions/import-file', body)).status).toBe(403)
    }
    source.current = null
    const phone = await pairedDevice(api)
    expect((await fromDevice(api, phone, { method: 'GET', path: `/tasks/${task.id}/export` })).status).toBe(403)
    const load = { method: 'POST', path: '/sessions/import-file', body }
    expect((await fromDevice(api, phone, load)).status).toBe(403)
    await auditEvents.settled()
    expect((await auditEvents.latest('task.exported'))?.subject_id).not.toBe(task.id)
  })

  it('says why an agent cannot be exported, and refuses a missing upload', async () => {
    const task = await sourceAgent()
    fs.rmSync(path.join(CLAUDE_HOME, 'projects', projectSlug(task.cwd)), { recursive: true })
    expect((await api.send('GET', `/tasks/${task.id}/export`)).error).toBe(
      'This agent has no conversation to export yet',
    )
    const linked = await sourceAgent()
    const file = path.join(CLAUDE_HOME, 'projects', projectSlug(linked.cwd), `${linked.session_id ?? ''}.jsonl`)
    fs.renameSync(file, `${file}.real`)
    fs.symlinkSync(`${file}.real`, file)
    expect((await api.send('GET', `/tasks/${linked.id}/export`)).status).toBe(409)
    const codex = await sourceAgent(transcript, 'codex')
    expect((await api.send('GET', `/tasks/${codex.id}/export`)).error).toBe('Only Claude agents can be exported')
    expect((await api.send('GET', '/tasks/not-a-task/export')).status).toBe(400)
    expect((await api.send('POST', '/sessions/import-file', { upload_id: randomUUID() })).status).toBe(404)
    const extra = { upload_id: randomUUID(), cwd: '/etc' }
    expect((await api.send('POST', '/sessions/import-file', extra)).status).toBe(400)
  })
})
