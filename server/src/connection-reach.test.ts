import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type tls from 'node:tls'
import type { Connection, Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { findBinary } from './binaries.js'
import { setConnectionValue } from './connections.js'
import { createProfile } from './credential-profiles.js'
import { tasks } from './db.js'
import { sandboxPlanFor } from './launch-plan.js'
import './runner.js'
import { loadSandboxCa } from './sandbox-ca.js'
import { sandboxContext } from './session-options.js'
import { sandboxPolicy } from './store/sandbox.js'
import { routeEgressForTests } from './task-proxy.js'
import { removeTaskSandbox, sandboxTmpDir, taskSandbox } from './task-sandbox.js'
import { setTaskProfile } from './tasks.js'
import { USER_AUTH } from './test-auth.js'
import { clearConnections, keyConnection } from './test-connections.js'

const FIRST = 'first.example.com'
const MOVED = 'moved-monitoring-workspace.germanywestcentral.prometheus.monitor.example.com'

const available = (() => {
  try {
    findBinary('socat')
    execFileSync(findBinary('bwrap'), ['--unshare-user', '--unshare-net', '--ro-bind', '/', '/', 'true'])
    return true
  } catch {
    return false
  }
})()

/** Bash commands of one running turn: each waits for its file, then calls a host with the key. */
const call = (go: string, host: string) =>
  `while [ ! -e /tmp/${go} ]; do sleep 0.05; done; ` +
  `curl -fsS -m 10 -H "Authorization: Bearer $EDIT_KEY" https://${host}/ 2>/dev/null || echo ${host}-refused; echo`
const RUNTIME = [call('one', FIRST), call('two', MOVED), call('three', MOVED)].join('\n')

describe.skipIf(!available)("the user's edit of a connection while a sandboxed agent runs", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-conn-reach-')))
  const seen: { host: string; authorization: string }[] = []
  const app = createApp()
  let server: https.Server
  let task: Task
  let connection: Connection

  beforeAll(async () => {
    const ca = await loadSandboxCa(path.join(root, 'upstream-ca'))
    await ca.cover([FIRST, MOVED])
    const contexts = new Map([
      [FIRST, await ca.contextFor(FIRST)],
      [MOVED, await ca.contextFor(MOVED)],
    ])
    const sni = (name: string, done: (error: Error | null, context?: tls.SecureContext) => void) => {
      done(null, contexts.get(name))
    }
    server = https.createServer({ SNICallback: sni }, (req, res) => {
      seen.push({ host: req.headers.host ?? '', authorization: req.headers.authorization ?? 'none' })
      res.end(`${req.headers.host ?? ''}-answered`)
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
    const profile = await createProfile(`Reach ${randomUUID().slice(0, 8)}`)
    connection = await keyConnection('edit_key', ['first', randomUUID()].join('-'), {
      hosts: [FIRST],
      profile_ids: [profile.id],
    })
    const id = `conn-reach-${randomUUID()}`
    const work = path.join(root, 'work')
    fs.mkdirSync(work)
    await tasks.insert({
      id,
      title: id,
      repo_id: null,
      cwd: work,
      worktree: false,
      pr_urls: [],
      profile_id: profile.id,
    })
    const stored = await tasks.get(id)
    if (stored === undefined) {
      throw new Error('Task was not stored')
    }
    task = stored
  })

  afterAll(async () => {
    routeEgressForTests(null)
    server.close()
    await removeTaskSandbox(task.id)
    await clearConnections()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('sends a new value and the new hosts on the next request of the same turn', async () => {
    const plan = await sandboxPlanFor(task, await sandboxPolicy.get())
    const sandbox = await taskSandbox(task, { ctx: sandboxContext(), plan })
    const child = sandbox.spawn('/bin/bash', ['-c', RUNTIME], { stdin: 'ignore' })
    let out = ''
    child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    const exited = new Promise<number | null>((resolve) => child.on('exit', resolve))
    const go = (name: string) => {
      fs.writeFileSync(path.join(sandboxTmpDir(task.id), name), '')
    }

    const second = ['second', randomUUID()].join('-')
    await setConnectionValue(connection.id, 'value', second)
    go('one')
    await vi.waitFor(() => {
      expect(out).toContain(`${FIRST}-answered`)
    })

    const { name, kind, env, header, mint, body } = connection
    const moved = await app.request(`/api/connections/${connection.id}`, {
      method: 'PUT',
      headers: { host: 'localhost', ...USER_AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({ name, kind, env, header, mint, body, hosts: [MOVED] }),
    })
    expect(moved.status).toBe(200)
    go('two')
    await vi.waitFor(() => {
      expect(out).toContain(`${MOVED}-answered`)
    })
    const empty = await createProfile(`Empty ${randomUUID().slice(0, 8)}`)
    await setTaskProfile(task, empty.id)
    go('three')
    expect(await exited).toBe(0)
    expect(out.trim().split('\n')).toEqual([`${FIRST}-answered`, `${MOVED}-answered`, `${MOVED}-refused`])
    expect(seen).toEqual([
      { host: FIRST, authorization: `Bearer ${second}` },
      { host: MOVED, authorization: `Bearer ${second}` },
    ])
    expect(out).not.toContain(second)
  }, 60_000)
})
