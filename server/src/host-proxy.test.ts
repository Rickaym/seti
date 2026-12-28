import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import https from 'node:https'
import net, { type AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type tls from 'node:tls'
import { promisify } from 'node:util'
import { DEFAULT_PROFILE_ID, type Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import * as credentials from './claude-credential.js'
import { sql, tasks } from './db.js'
import { hostProxyEnv } from './host-proxy.js'
import { launchPlan } from './launch-plan.js'
import { loadSandboxCa } from './sandbox-ca.js'
import { sandboxStamp } from './sandbox-stamp.js'
import { githubTokens } from './secrets.js'
import { permissionRules } from './store/permissions.js'
import { setUnsandboxedProxy } from './store/task-proxy.js'
import { readLoopback, writeLoopback } from './task-loopback.js'
import { closeTaskProxy, refreshClaudeLogin, routeEgressForTests } from './task-proxy.js'
import { clearConnections, keyConnection } from './test-connections.js'

vi.mock('./github.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  viewerLogin: async () => Promise.resolve('acme'),
  gh: async () => Promise.reject(new Error('offline')),
}))

const HOSTS = ['api.github.com', 'slack.com', 'api.anthropic.com'] as const
const GITHUB_VALUE = `ghp_${randomUUID().replaceAll('-', '')}`
const SLACK_VALUE = `xoxb-${randomUUID()}`
const run = promisify(execFile)

/** What the fake hosts were sent: host, method, path and the whole Authorization header. */
interface Seen {
  host: string
  method: string
  path: string
  authorization: string
}

/** Runs curl as an unsandboxed agent's process would, with only PATH and the variables given. */
async function curl(env: Record<string, string>, args: readonly string[]): Promise<string> {
  const { stdout } = await run('curl', ['-sS', '-m', '20', ...args], {
    env: { PATH: process.env.PATH ?? '', HOME: os.tmpdir(), ...env },
  })
  return stdout
}

describe("Seti's proxy for an agent outside the sandbox", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-host-proxy-')))
  const seen: Seen[] = []
  createApp()
  let server: https.Server
  let task: Task

  beforeAll(async () => {
    const ca = await loadSandboxCa(path.join(root, 'upstream-ca'))
    await ca.cover([...HOSTS])
    const contexts = new Map(await Promise.all(HOSTS.map(async (host) => [host, await ca.contextFor(host)] as const)))
    const sni = (name: string, done: (error: Error | null, context?: tls.SecureContext) => void) => {
      done(null, contexts.get(name as (typeof HOSTS)[number]))
    }
    server = https.createServer({ SNICallback: sni }, (req, res) => {
      const host = (req.headers.host ?? '').split(':')[0] ?? ''
      seen.push({ host, method: req.method ?? '', path: req.url ?? '', authorization: req.headers.authorization ?? '' })
      req.resume()
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":true}')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    routeEgressForTests({
      upstream: {
        address: async () => Promise.resolve({ host: '127.0.0.1', port }),
        tls: { ca: fs.readFileSync(path.join(ca.publicDir, 'ca.pem'), 'utf8') },
      },
      refused: () => undefined,
    })
    await githubTokens(DEFAULT_PROFILE_ID).setDefault(GITHUB_VALUE)
    await keyConnection('host_slack', SLACK_VALUE, {
      hosts: ['slack.com'],
      header: { name: 'Authorization', template: 'Bearer {{value}}' },
      profile_ids: [DEFAULT_PROFILE_ID],
    })
    const id = `host-proxy-${randomUUID()}`
    const work = path.join(root, 'work')
    fs.mkdirSync(work)
    await tasks.insert({ id, title: id, repo_id: null, cwd: work, worktree: false, pr_urls: [], sandbox: false })
    const stored = await tasks.get(id)
    if (stored === undefined) {
      throw new Error('Task was not stored')
    }
    task = stored
  })

  afterAll(async () => {
    routeEgressForTests(null)
    server.close()
    await closeTaskProxy(task.id)
    await githubTokens(DEFAULT_PROFILE_ID).clearDefault()
    await clearConnections()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('changes nothing while the switch is off: no proxy, no variables, the same session key', async () => {
    const plan = await launchPlan(task)
    expect(plan.sandbox).toBeNull()
    expect(plan.hostProxy).toBeNull()
    expect(plan.grant.loopback).toBeUndefined()
    expect(await hostProxyEnv(task.id, plan)).toEqual({})
    expect(readLoopback(task.id)).toBeNull()
    expect(Object.keys(await sandboxStamp(task))).not.toContain('proxy')
  })

  describe('with the switch on', () => {
    let env: Record<string, string>

    beforeAll(async () => {
      await setUnsandboxedProxy(task.id, true)
      const on = await tasks.get(task.id)
      if (on === undefined) {
        throw new Error('Task was not stored')
      }
      task = on
      const plan = await launchPlan(task)
      expect(plan.hostProxy).toEqual({ github: true })
      env = { ...(await hostProxyEnv(task.id, plan)), HOST_SLACK: plan.grant.connections[0]?.placeholder ?? '' }
    })

    it('changes the login used for model requests on the same proxy at a turn boundary', async () => {
      const login = vi
        .spyOn(credentials, 'claudeCredential')
        .mockImplementation(async (key) => Promise.resolve({ source: 'login', token: key ?? 'original' }))
      const read = async () => curl(env, ['https://api.anthropic.com/v1/models'])
      try {
        refreshClaudeLogin(task.id, 'first')
        await read()
        expect(seen.at(-1)?.authorization).toBe('Bearer first')
        refreshClaudeLogin(task.id, 'second')
        await read()
        expect(seen.at(-1)?.authorization).toBe('Bearer second')
      } finally {
        refreshClaudeLogin(task.id, null)
        login.mockRestore()
      }
    })

    it('points the processes at a loopback listener, with CA files that hold no key', () => {
      const at = readLoopback(task.id)
      expect(at).not.toBeNull()
      expect(env.HTTPS_PROXY).toBe(`http://seti:${at?.token ?? ''}@127.0.0.1:${String(at?.port ?? 0)}`)
      expect(env.GH_TOKEN).not.toBe(GITHUB_VALUE)
      for (const file of [env.NODE_EXTRA_CA_CERTS, env.SSL_CERT_FILE]) {
        expect(fs.readFileSync(file ?? '', 'utf8')).not.toMatch(/PRIVATE KEY/)
      }
      expect(JSON.stringify(env)).not.toContain(SLACK_VALUE)
    })

    it("swaps a connection's value in on its host, through the proxy", async () => {
      seen.length = 0
      const out = await curl(env, [
        '-H',
        `Authorization: Bearer ${env.HOST_SLACK ?? ''}`,
        'https://slack.com/api/auth.test',
      ])
      expect(out).toBe('{"ok":true}')
      expect(seen).toEqual([
        { host: 'slack.com', method: 'GET', path: '/api/auth.test', authorization: `Bearer ${SLACK_VALUE}` },
      ])
    })

    it('reaches the host from Node too, which reads the proxy URL with its token and the CA file', async () => {
      seen.length = 0
      const script =
        "const r = await fetch('https://slack.com/api/auth.test', " +
        '{ headers: { authorization: `Bearer ${process.env.HOST_SLACK}` } }); console.log(r.status)'
      const { stdout } = await run(process.execPath, ['--input-type=module', '-e', script], {
        env: { PATH: process.env.PATH ?? '', ...env },
      })
      expect(stdout.trim()).toBe('200')
      expect(seen.map((each) => each.authorization)).toEqual([`Bearer ${SLACK_VALUE}`])
    })

    it('refuses a client without the token, so another local user cannot use the listener', async () => {
      const at = readLoopback(task.id)
      const url = `http://127.0.0.1:${String(at?.port ?? 0)}`
      const bare = { ...env, HTTPS_PROXY: url, https_proxy: url }
      const out = await curl(bare, ['-o', '/dev/null', '-w', '%{http_code}', 'https://slack.com/']).catch(
        (e: unknown) => String(e),
      )
      expect(out).toMatch(/407/)
    })

    it("lets a GitHub write through with the credential's token on the user's Allow rule", async () => {
      seen.length = 0
      await permissionRules.add(task.id, 'allow', 'GitHub(comment)')
      const comment = ['-X', 'POST', '-H', 'content-type: application/json', '-d', '{"body":"hi"}']
      await curl(env, [...comment, 'https://api.github.com/repos/acme/web/issues/1/comments'])
      expect(seen).toEqual([
        {
          host: 'api.github.com',
          method: 'POST',
          path: '/repos/acme/web/issues/1/comments',
          authorization: `Bearer ${GITHUB_VALUE}`,
        },
      ])
    })

    it('holds a GitHub write no rule allows and asks the user, as in the sandbox', async () => {
      seen.length = 0
      const label = ['-X', 'POST', '-H', 'content-type: application/json', '-d', '{"labels":["x"]}']
      const held = curl(env, [...label, 'https://api.github.com/repos/acme/web/issues/2/labels']).catch(() => '')
      await vi.waitFor(
        async () => {
          const asks = await sql<{ id: string }[]>`SELECT id FROM permission_request
            WHERE task_id = ${task.id} AND kind = 'egress' AND state = 'pending'`
          expect(asks).toHaveLength(1)
        },
        { timeout: 15_000 },
      )
      expect(seen, 'nothing left while the user decides').toEqual([])
      await closeTaskProxy(task.id)
      await held
    }, 30_000)

    it('takes a new token when another process holds its last port, which keeps the old one', async () => {
      await closeTaskProxy(task.id)
      const squatter = net.createServer()
      await new Promise<void>((resolve) => squatter.listen(0, '127.0.0.1', resolve))
      const taken = (squatter.address() as AddressInfo).port
      const old = 'c'.repeat(32)
      writeLoopback(task.id, { port: taken, token: old })
      try {
        await hostProxyEnv(task.id, await launchPlan(task))
        const now = readLoopback(task.id)
        expect(now?.port).not.toBe(taken)
        expect(now?.token).not.toBe(old)
      } finally {
        squatter.close()
        await closeTaskProxy(task.id)
      }
    })
  })
})
