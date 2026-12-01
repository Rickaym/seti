import fs from 'node:fs'
import path from 'node:path'
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import type { PendingRequests, Share, ShareLink } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { SETI_HOME } from './config.js'
import { tasks } from './db.js'
import { publishHeld, refreshShare, setShareFollow } from './share-follow.js'
import { setSharing } from './shares.js'
import { auditEvents } from './store/audit.js'
import { sha256 } from './task-files.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof Sdk>()),
  query: (_params: { prompt: unknown; options?: Options }) => {
    const session = (async function* () {
      await Promise.resolve()
      yield* []
    })()
    return Object.assign(session, { close: () => undefined })
  },
}))

const scratch = fs.mkdtempSync(path.join(path.dirname(SETI_HOME), 'share-follow-'))
const cwd = path.join(scratch, 'agent')
const outside = path.join(scratch, 'outside')
const app = createApp()
const BASE = { host: '127.0.0.1:3006', origin: 'http://127.0.0.1:3006' }
const USER = { ...BASE, ...USER_AUTH }
const EA = { ...BASE, ...EA_AUTH }
const TASK = 'share-follow-task'
const TOKEN = `ghp_${'a1B2c3D4'.repeat(5)}`
const OTHER_TOKEN = `ghp_${'z9Y8x7W6'.repeat(5)}`

const api = async (headers: Record<string, string>, method: string, url: string, body?: unknown) =>
  app.request(`/api${url}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

async function data<T>(res: Response): Promise<T> {
  expect(res.status, await res.clone().text()).toBe(200)
  return ((await res.json()) as { data: T }).data
}

const detailOf = async (res: Response) => ((await res.json()) as { error: { detail: string } }).error.detail

const file = (name: string) => path.join(cwd, name)

const write = (name: string, content: string | Buffer) => {
  fs.rmSync(file(name), { force: true })
  fs.writeFileSync(file(name), content)
}

async function share(name: string, content: string | Buffer, extra: Record<string, unknown> = {}) {
  write(name, content)
  const link = await data<ShareLink>(
    await api(USER, 'POST', `/tasks/${TASK}/shares`, { root: 'cwd', path: name, ...extra }),
  )
  return { id: link.share.id, token: link.url.slice(link.url.lastIndexOf('/') + 1) }
}

const served = async (token: string) =>
  (await app.request(`/share/${token}/raw`, { headers: { host: BASE.host } })).text()

const shareOf = async (id: string) =>
  (await data<{ shares: Share[] }>(await api(USER, 'GET', '/shares'))).shares.find((each) => each.id === id)

beforeAll(async () => {
  fs.mkdirSync(cwd, { recursive: true })
  fs.mkdirSync(outside, { recursive: true })
  fs.writeFileSync(path.join(outside, 'elsewhere.txt'), 'outside\n')
  await tasks.insert({ id: TASK, title: 'Follower', repo_id: null, cwd, worktree: false, pr_urls: [] })
  await setSharing(true)
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

describe('a link that follows its file', () => {
  it('publishes a clean change, and leaves an unchanged file alone', async () => {
    const { id, token } = await share('report.txt', 'version one\n')
    expect((await shareOf(id))?.follow).toBe(true)
    expect(await refreshShare(id)).toBe('unchanged')
    write('report.txt', 'version two\n')
    expect(await refreshShare(id)).toBe('published')
    expect(await served(token)).toBe('version two\n')
    expect(await shareOf(id)).toMatchObject({ version: 2, held: null, scan_override: false })
    expect(await auditEvents.latest('task.share_refreshed')).toMatchObject({
      actor: 'system',
      subject_id: TASK,
      detail: { path: 'report.txt', version: 2 },
    })
    expect(await refreshShare(id)).toBe('unchanged')
  })

  it('lets the next load show the new version: nothing is stored, and the card address moves', async () => {
    const { id, token } = await share('card.txt', 'before\n')
    write('card.txt', 'after\n')
    expect(await refreshShare(id)).toBe('published')
    const page = await app.request(`/share/${token}`, { headers: { host: BASE.host } })
    expect(page.headers.get('cache-control')).toBe('no-store')
    expect(page.headers.get('etag')).toBeNull()
    expect(await page.text()).toContain(`/share/${token}/card.png?v=2`)
  })

  it('holds a change with findings once, keeps the last clean version, and lists it in Requests', async () => {
    const { id, token } = await share('leaky.txt', 'clean\n')
    write('leaky.txt', `clean\ntoken ${TOKEN}\n`)
    expect(await refreshShare(id)).toBe('held')
    expect(await served(token)).toBe('clean\n')
    const held = (await shareOf(id))?.held
    expect(held).toMatchObject({ reason: 'leaky.txt looks like it holds secrets on line 2', findings: [{ line: 2 }] })
    expect(held?.sha256).toBe(sha256(Buffer.from(`clean\ntoken ${TOKEN}\n`)))
    const audited = await auditEvents.latest('task.share_refresh_held')
    expect(audited).toMatchObject({ actor: 'system', detail: { path: 'leaky.txt', lines: ['2'] } })
    expect(JSON.stringify(audited)).not.toContain(TOKEN)
    expect(await refreshShare(id)).toBe('unchanged')
    const pending = await data<PendingRequests>(await api(USER, 'GET', '/requests'))
    expect(pending.shares).toContainEqual(expect.objectContaining({ id, path: 'leaky.txt', task_title: 'Follower' }))
    write('leaky.txt', 'clean\n')
    expect(await refreshShare(id)).toBe('unchanged')
    expect((await shareOf(id))?.held).toBeNull()
  })

  it('holds a file grown past the limit, deleted, of another type or turned into a symlink', async () => {
    const big = await share('grows.txt', 'small\n')
    write('grows.txt', Buffer.alloc(10 * 1024 * 1024 + 1))
    expect(await refreshShare(big.id)).toBe('held')
    expect((await shareOf(big.id))?.held?.reason).toBe('grows.txt is larger than the 10 MB a share holds')

    const gone = await share('gone.txt', 'here\n')
    fs.rmSync(file('gone.txt'))
    expect(await refreshShare(gone.id)).toBe('held')
    expect((await shareOf(gone.id))?.held).toMatchObject({ reason: 'gone.txt does not exist', sha256: null })
    expect(await served(gone.token)).toBe('here\n')

    const typed = await share('blob', 'plain words\n')
    write('blob', Buffer.from([0, 1, 2, 3, 0, 255, 0, 7]))
    expect(await refreshShare(typed.id)).toBe('held')
    expect((await shareOf(typed.id))?.held?.reason).toBe('blob is now another type of file')

    const linked = await share('linked.txt', 'mine\n')
    write('target.txt', 'another file\n')
    fs.rmSync(file('linked.txt'))
    fs.symlinkSync(file('target.txt'), file('linked.txt'))
    expect(await refreshShare(linked.id)).toBe('held')
    expect((await shareOf(linked.id))?.held?.reason).toBe('linked.txt now leads to another file')
    fs.rmSync(file('linked.txt'))
    fs.symlinkSync(path.join(outside, 'elsewhere.txt'), file('linked.txt'))
    expect(await refreshShare(linked.id)).toBe('held')
    expect(await served(linked.token)).toBe('mine\n')
    expect(await auditEvents.latest('task.share_refresh_held')).toMatchObject({ detail: { path: 'linked.txt' } })
  })

  it('skips a frozen link, and the user alone freezes or follows', async () => {
    const { id, token } = await share('frozen.txt', 'first\n', { follow: false })
    write('frozen.txt', 'second\n')
    expect(await refreshShare(id)).toBe('skipped')
    expect(await served(token)).toBe('first\n')
    const what = 'The EA cannot share files outside Seti; the user does that in Seti'
    expect(await detailOf(await api(EA, 'PUT', `/shares/${id}/follow`, { follow: true }))).toBe(what)
    const agent = { id: TASK, title: 'Follower', seti_control: 'full' as const }
    await expect(asAgent(agent, async () => setShareFollow(id, true))).rejects.toThrow(
      'Agents cannot share files outside Seti',
    )
    expect((await data<Share>(await api(USER, 'PUT', `/shares/${id}/follow`, { follow: true }))).follow).toBe(true)
    expect(await auditEvents.latest('task.share_follow')).toMatchObject({ actor: 'user', detail: { follow: true } })
    expect(await refreshShare(id)).toBe('published')
  })
})

describe('Publish this version', () => {
  it('publishes the held version the user saw, with its findings, by the user alone', async () => {
    const { id, token } = await share('notes.txt', 'plain\n')
    const content = `plain\n${TOKEN}\n`
    write('notes.txt', content)
    expect(await refreshShare(id)).toBe('held')
    const sha = sha256(Buffer.from(content))
    const agent = { id: TASK, title: 'Follower', seti_control: 'full' as const }
    await expect(asAgent(agent, async () => publishHeld(id, sha))).rejects.toThrow(
      'Agents cannot share files outside Seti',
    )
    const what = 'The EA cannot share files outside Seti; the user does that in Seti'
    expect(await detailOf(await api(EA, 'POST', `/shares/${id}/publish`, { sha256: sha }))).toBe(what)
    const wrong = await api(USER, 'POST', `/shares/${id}/publish`, { sha256: 'f'.repeat(64) })
    expect(wrong.status).toBe(409)
    const published = await data<Share>(await api(USER, 'POST', `/shares/${id}/publish`, { sha256: sha }))
    expect(published).toMatchObject({ held: null, scan_override: true, version: 2 })
    expect(await served(token)).toBe(content)
    expect(await auditEvents.latest('task.share_updated')).toMatchObject({
      actor: 'user',
      detail: { scan_override: true },
    })
  })

  it('refuses a version that changed again since the user looked, and holds the new one instead', async () => {
    const { id, token } = await share('race.txt', 'plain\n')
    const seen = `plain\n${TOKEN}\n`
    write('race.txt', seen)
    expect(await refreshShare(id)).toBe('held')
    write('race.txt', `other\nmore\n${OTHER_TOKEN}\n`)
    const res = await api(USER, 'POST', `/shares/${id}/publish`, { sha256: sha256(Buffer.from(seen)) })
    expect(res.status).toBe(409)
    expect(await detailOf(res)).toBe('race.txt changed again since you looked; review it now')
    expect(await served(token)).toBe('plain\n')
    expect((await shareOf(id))?.held).toMatchObject({
      reason: 'race.txt looks like it holds secrets on line 3',
      sha256: sha256(Buffer.from(`other\nmore\n${OTHER_TOKEN}\n`)),
    })
  })
})
