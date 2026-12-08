import fs from 'node:fs'
import path from 'node:path'
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import type { PublicAddresses, ShareLink } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { webhooks } from './channels/service.js'
import { hmacHex } from './channels/signature.js'
import { SETI_HOME, type PublicAccess } from './config.js'
import { tasks } from './db.js'
import { setPublicAddress } from './public-addresses.js'
import { surfaceAllows } from './public-surface.js'
import { auditEvents } from './store/audit.js'
import { userApi } from './test-api.js'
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

const ACCESS: PublicAccess = {
  hostname: 'seti.example.com',
  origin: 'https://seti.example.com',
  cloudflare: { team: 'myteam.cloudflareaccess.com', aud: 'a'.repeat(64), allowed: null },
}
const SHARE_HOST = 'share.example.com'
const HOOKS_HOST = 'hooks.example.com'
const TUNNEL = { 'cf-ray': '8f00-AMS', 'cf-connecting-ip': '198.51.100.9' }
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)
const PAGE = '<!doctype html><html><body><script>document.body.textContent = "ran"</script></body></html>\n'
const TASK = 'surface-share-task'
const TOKEN = 'A'.repeat(43)
const HOOK = `/hooks/${'h'.repeat(24)}`
const scratch = fs.mkdtempSync(path.join(path.dirname(SETI_HOME), 'public-surface-'))
const app = createApp({ access: ACCESS, verify: async () => Promise.resolve('me@example.com') })
const { sendRaw } = userApi(app, { headers: {} })
const hooks = userApi(app, { prefix: '', headers: {} })
const LOOPBACK = { host: '127.0.0.1:3006', origin: 'http://127.0.0.1:3006' }

async function data<T>(res: Response): Promise<T> {
  expect(res.status, await res.clone().text()).toBe(200)
  return ((await res.json()) as { data: T }).data
}

const onHost = async (host: string, url: string, method = 'GET', headers: Record<string, string> = {}) =>
  hooks.sendRaw(method, url, undefined, { host, ...TUNNEL, ...headers })

const setAddress = async (surface: string, url: string | null, headers = { ...LOOPBACK, ...USER_AUTH }) =>
  sendRaw('PUT', `/public-addresses/${surface}`, { url }, headers)

const tokenOf = (link: ShareLink) => link.url.slice(link.url.lastIndexOf('/') + 1)

async function share(file: string): Promise<ShareLink> {
  const input = { root: 'cwd', path: file, link_preview: true }
  return data<ShareLink>(await sendRaw('POST', `/tasks/${TASK}/shares`, input, { ...LOOPBACK, ...USER_AUTH }))
}

/** A bare 404: no app, no sign-in, no redirect to Seti's own host and no cookie. */
async function expectBare404(res: Response, what: string) {
  expect(res.status, what).toBe(404)
  expect(await res.text(), what).toBe('Not found\n')
  expect(res.headers.get('set-cookie'), what).toBeNull()
  expect(res.headers.get('location'), what).toBeNull()
}

beforeAll(async () => {
  const cwd = path.join(scratch, 'agent')
  fs.mkdirSync(path.join(cwd, 'img'), { recursive: true })
  fs.writeFileSync(path.join(cwd, 'img', 'chart.png'), PNG)
  fs.writeFileSync(path.join(cwd, 'notes.md'), '# Notes\n\n![chart](img/chart.png)\n')
  fs.writeFileSync(path.join(cwd, 'page.html'), PAGE)
  await tasks.insert({ id: TASK, title: 'Publisher', repo_id: null, cwd, worktree: false, pr_urls: [] })
  await data(await sendRaw('PUT', '/shares/settings', { enabled: true }, { ...LOOPBACK, ...USER_AUTH }))
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

describe('what a surface host serves', () => {
  const link = `/share/${TOKEN}`
  const table: [string, string, boolean, boolean][] = [
    ['GET', link, true, false],
    ['HEAD', link, true, false],
    ['GET', `${link}/raw`, true, false],
    ['GET', `${link}/card.png`, true, false],
    ['GET', `${link}/frame`, true, false],
    ['GET', `${link}/code`, true, false],
    ['GET', `${link}/p/1`, true, false],
    ['POST', link, false, false],
    ['GET', `${link}/p/51`, false, false],
    ['GET', '/share', false, false],
    ['POST', HOOK, false, true],
    ['GET', HOOK, false, false],
    ['POST', `${HOOK}/`, false, false],
    ['POST', '/hooks/short', false, false],
    ['GET', '/', false, false],
    ['GET', '/api/ping', false, false],
    ['POST', '/api/auth/signin', false, false],
  ]
  it.each(table)('%s %s: share host %s, hooks host %s', (method, url, onShare, onHooks) => {
    expect(surfaceAllows(['share'], method, url)).toBe(onShare)
    expect(surfaceAllows(['hooks'], method, url)).toBe(onHooks)
    expect(surfaceAllows(['share', 'hooks'], method, url)).toBe(onShare || onHooks)
  })
})

describe('public addresses', () => {
  it('start unset, and only a bare https origin on another public hostname is taken', async () => {
    expect(
      await data<PublicAddresses>(await sendRaw('GET', '/public-addresses', undefined, { ...LOOPBACK, ...USER_AUTH })),
    ).toEqual({
      share: null,
      hooks: null,
    })
    for (const bad of ['http://share.example.com', 'https://share.example.com/x', 'https://localhost', 'share']) {
      expect((await setAddress('share', bad)).status, bad).toBe(400)
    }
    expect((await setAddress('nope', `https://${SHARE_HOST}`)).status).toBe(400)
    expect((await setAddress('share', 'https://seti.example.com')).status).toBe(400)
  })

  it('refuse the EA and agents', async () => {
    expect((await setAddress('share', `https://${SHARE_HOST}`, { ...LOOPBACK, ...EA_AUTH })).status).toBe(403)
    const agent = { id: TASK, title: 'Publisher', seti_control: 'full' as const }
    await expect(asAgent(agent, async () => setPublicAddress('share', `https://${SHARE_HOST}`, null))).rejects.toThrow(
      /Agents cannot/,
    )
  })

  it('are set by the user and audited with the origin alone', async () => {
    const set = await data<PublicAddresses>(await setAddress('share', `https://${SHARE_HOST.toUpperCase()}`))
    expect(set).toEqual({ share: `https://${SHARE_HOST}`, hooks: null })
    expect((await auditEvents.latest('system.public_address_changed'))?.detail).toEqual({
      surface: 'share',
      origin: `https://${SHARE_HOST}`,
    })
    await data(await setAddress('hooks', `https://${HOOKS_HOST}`))
    expect((await auditEvents.latest('system.public_address_changed'))?.detail).toEqual({
      surface: 'hooks',
      origin: `https://${HOOKS_HOST}`,
    })
  })
})

describe('the share and hooks hosts', () => {
  let notes = ''
  let rendered = ''
  let notesUrl = ''

  beforeAll(async () => {
    await data(await setAddress('share', `https://${SHARE_HOST}`))
    await data(await setAddress('hooks', `https://${HOOKS_HOST}`))
    const link = await share('notes.md')
    notesUrl = link.url
    notes = `/share/${tokenOf(link)}`
    rendered = `/share/${tokenOf(await share('page.html'))}`
  })

  it('answer every route of the app with a bare 404', async () => {
    const urls = new Set(['/', '/index.html', '/assets/app.js', '/settings/sharing', `/share/${TOKEN}/live`])
    for (const route of app.routes) {
      urls.add(route.path.replace(/:[^/]+/g, 'x').replace(/\*/g, 'x'))
    }
    for (const url of urls) {
      for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
        await expectBare404(await onHost(SHARE_HOST, url, method), `${method} ${url} on the share host`)
        await expectBare404(await onHost(HOOKS_HOST, url, method), `${method} ${url} on the hooks host`)
      }
    }
  })

  it("never finish an MCP sign-in, which only Seti's own host does, behind its sign-in", async () => {
    const callback = '/api/mcp/auth/callback?code=c0de&state=s7ate'
    for (const host of [SHARE_HOST, HOOKS_HOST]) {
      await expectBare404(await onHost(host, callback), `the callback on ${host}`)
      await expectBare404(await onHost(host, '/api/mcp/tracker/auth/start', 'POST'), `a start on ${host}`)
    }
    const own = await onHost(ACCESS.hostname, callback)
    expect(own.status).not.toBe(200)
    expect(own.headers.get('location')).toBeNull()
    expect(await own.text()).not.toContain('Signed in')
  })

  it('serve a share on the share host only, with its page, download, image, card, frame and code', async () => {
    expect(notesUrl).toBe(`https://${SHARE_HOST}${notes}`)
    const page = await onHost(SHARE_HOST, notes)
    expect(page.status).toBe(200)
    const html = await page.text()
    expect(html).toContain(`https://${SHARE_HOST}${notes}/card.png`)
    expect(page.headers.get('content-security-policy')).toContain(`img-src https://${SHARE_HOST}${notes}/p/`)
    expect(page.headers.get('strict-transport-security')).toMatch(/^max-age=/)
    expect(page.headers.get('set-cookie')).toBeNull()
    for (const part of ['/raw', '/p/1', '/card.png']) {
      expect((await onHost(SHARE_HOST, `${notes}${part}`)).status, part).toBe(200)
    }
    expect((await onHost(SHARE_HOST, notes, 'HEAD')).status).toBe(200)
    await expectBare404(await onHost(HOOKS_HOST, notes), 'a share on the hooks host')
    const shell = await onHost(SHARE_HOST, rendered)
    expect(shell.status).toBe(200)
    expect(shell.headers.get('content-security-policy')).toContain(`frame-src https://${SHARE_HOST}${rendered}/frame`)
    const frame = await onHost(SHARE_HOST, `${rendered}/frame`, 'GET', { 'sec-fetch-dest': 'iframe' })
    expect(frame.status).toBe(200)
    expect(frame.headers.get('content-security-policy')).toContain('sandbox allow-scripts')
    expect(frame.headers.get('content-security-policy')).not.toContain('allow-same-origin')
    expect((await onHost(SHARE_HOST, `${rendered}/code`)).status).toBe(200)
  })

  it('keep serving links on Seti own host', async () => {
    const page = await onHost(ACCESS.hostname, notes)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain(`${ACCESS.origin}${notes}/card.png`)
  })

  it('take a webhook delivery on the hooks host or Seti own host, never on the share host', async () => {
    const created = await webhooks.create({ name: 'Surface', preset: 'generic', subscribe_ea: false, mapping: {} })
    expect(created.channel.public_url).toBe(`https://${HOOKS_HOST}${created.channel.path}`)
    const body = '{"title":"x"}'
    const headers = {
      'content-type': 'application/json',
      'x-seti-signature': `sha256=${hmacHex(created.secret ?? '', body)}`,
    }
    const deliver = async (host: string) =>
      hooks.sendText('POST', created.channel.path, body, { host, ...TUNNEL, ...headers })
    expect((await deliver(HOOKS_HOST)).status).toBe(200)
    expect((await deliver(ACCESS.hostname)).status).toBe(200)
    await expectBare404(await deliver(SHARE_HOST), 'a webhook on the share host')
  })

  it('serve both surfaces when both addresses name one host', async () => {
    await data(await setAddress('hooks', `https://${SHARE_HOST}`))
    expect((await onHost(SHARE_HOST, notes)).status).toBe(200)
    expect((await onHost(HOOKS_HOST, notes)).status, 'a host no longer set').toBe(403)
    await data(await setAddress('hooks', null))
    await expectBare404(await onHost(SHARE_HOST, HOOK, 'POST'), 'a cleared hooks address')
  })
})

describe('an MCP sign-in callback on loopback', () => {
  const callback = '/api/mcp/auth/callback?code=c0de&state=s7ate'

  it('without a credential moves the browser to the same address once, with no script', async () => {
    const hop = await hooks.sendRaw('GET', callback, undefined, { host: LOOPBACK.host })
    expect(hop.status).toBe(200)
    const page = await hop.text()
    expect(page).toContain(
      '<meta http-equiv="refresh" content="0;url=/api/mcp/auth/callback?code=c0de&amp;state=s7ate&amp;hop=1">',
    )
    expect(page).not.toContain('<script')
    expect(hop.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(hop.headers.get('set-cookie')).toBeNull()
    const again = await hooks.sendRaw('GET', `${callback}&hop=1`, undefined, { host: LOOPBACK.host })
    expect(again.status).toBe(401)
  })
})
