import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { removeAgentDocker } from './cleanup.js'
import { daemonPolicy } from './daemon-policy.js'
import { daemonCall, daemonSocket } from './daemon.js'
import { startDockerProxy, type DockerProxy } from './proxy.js'

const run = promisify(execFile)
const IMAGE = 'busybox:1.36'
const COMPOSE_IMAGE = 'alpine:3.20'
const daemon = daemonSocket()

/** Runs only beside a Docker daemon that already has the test image, so it never pulls. */
async function ready(): Promise<boolean> {
  if (!fs.existsSync(daemon)) {
    return false
  }
  const answer = await daemonCall('GET', `/images/${IMAGE}/json`, undefined, daemon).catch(() => null)
  return answer?.status === 200
}

const hasImage = async (ref: string) =>
  (await daemonCall('GET', `/images/${ref}/json`, undefined, daemon)).status === 200
const composeWorks = async () =>
  run('docker', ['compose', 'version']).then(
    () => true,
    () => false,
  )

const available = await ready()
const tag = randomBytes(4).toString('hex')
const taskId = `itest-${tag}`
let dir = ''
let socket = ''
let proxy: DockerProxy | null = null
let foreignId = ''

/** One call through the guarded socket, as a client in the sandbox makes it. */
async function call(method: string, url: string, body?: unknown): Promise<{ status: number; body: unknown }> {
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body))
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath: socket,
        method,
        path: url,
        headers: payload === undefined ? {} : { 'content-type': 'application/json' },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          resolve({ status: res.statusCode ?? 0, body: text === '' ? null : (JSON.parse(text) as unknown) })
        })
      },
    )
    req.on('error', reject)
    req.end(payload)
  })
}

const message = (answer: { body: unknown }) => JSON.stringify(answer.body)

describe.skipIf(!available)("an agent's guarded Docker socket against a real daemon", () => {
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-docker-it-'))
    fs.mkdirSync(path.join(dir, 'proj', 'app'), { recursive: true })
    socket = path.join(dir, 'docker.sock')
    const grant = { roots: [path.join(dir, 'proj')], hidden: [], memory_mb: 512, cpu_percent: 100 }
    proxy = await startDockerProxy(
      socket,
      daemon,
      daemonPolicy(taskId, () => grant, daemon),
    )
    const foreign = await daemonCall(
      'POST',
      `/containers/create?name=seti-itest-foreign-${tag}`,
      { Image: IMAGE, Cmd: ['sleep', '60'] },
      daemon,
    )
    foreignId = (foreign.body as { Id?: string }).Id ?? ''
  })

  afterAll(async () => {
    await removeAgentDocker(taskId, daemon)
    if (foreignId !== '') {
      await daemonCall('DELETE', `/containers/${foreignId}?force=1`, undefined, daemon)
    }
    await proxy?.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('starts and lists its own labelled container, and never shows the foreign one', async () => {
    const created = await call('POST', `/v1.47/containers/create?name=seti-itest-own-${tag}`, {
      Image: IMAGE,
      Cmd: ['sleep', '30'],
      HostConfig: { Binds: [`${path.join(dir, 'proj')}:/w`] },
    })
    expect(created.status, message(created)).toBe(201)
    const id = (created.body as { Id: string }).Id
    expect((await call('POST', `/containers/${id}/start`)).status).toBe(204)
    const listed = (await call('GET', '/containers/json?all=1')).body as { Id: string }[]
    expect(listed.map((entry) => entry.Id)).toEqual([id])
    const inspected = (await call('GET', `/containers/${id}/json`)).body as {
      Config: { Labels: Record<string, string> }
    }
    expect(inspected.Config.Labels['seti.task']).toBe(taskId)
  })

  it('refuses a privileged run, a host bind and any touch of a container it did not make', async () => {
    const privileged = await call('POST', '/containers/create', { Image: IMAGE, HostConfig: { Privileged: true } })
    expect([privileged.status, message(privileged)]).toEqual([403, expect.stringContaining('privileged containers')])
    const bind = await call('POST', '/containers/create', { Image: IMAGE, HostConfig: { Binds: ['/etc:/x:ro'] } })
    expect([bind.status, message(bind)]).toEqual([403, expect.stringContaining('a bind of /etc')])
    for (const [method, url] of [
      ['GET', `/containers/${foreignId}/json`],
      ['POST', `/containers/${foreignId}/stop`],
      ['DELETE', `/containers/${foreignId}?force=1`],
    ] as const) {
      const answer = await call(method, url)
      expect([answer.status, message(answer)]).toEqual([403, expect.stringContaining('not one of them')])
    }
    expect((await daemonCall('GET', `/containers/${foreignId}/json`, undefined, daemon)).status).toBe(200)
  })

  it('runs a compose project of two services with a healthcheck, a build and a read-only bind', async () => {
    if (!(await composeWorks()) || !(await hasImage(COMPOSE_IMAGE))) {
      return
    }
    const proj = path.join(dir, 'proj')
    fs.writeFileSync(
      path.join(proj, 'app', 'Dockerfile'),
      'FROM busybox:1.36\nRUN echo built > /built.txt\nCMD ["sleep", "300"]\n',
    )
    fs.writeFileSync(
      path.join(proj, 'compose.yaml'),
      [
        'services:',
        '  db:',
        `    image: ${COMPOSE_IMAGE}`,
        '    command: ["sh", "-c", "touch /data/ready && sleep 300"]',
        '    volumes: [dbdata:/data]',
        '    healthcheck: { test: ["CMD", "test", "-f", "/data/ready"], interval: 1s, retries: 20 }',
        '  app:',
        '    build: ./app',
        '    depends_on: { db: { condition: service_healthy } }',
        '    volumes: [./app:/src]',
        'volumes: { dbdata: {} }',
        '',
      ].join('\n'),
    )
    fs.mkdirSync(path.join(dir, 'config'))
    const env = {
      ...process.env,
      DOCKER_HOST: `unix://${socket}`,
      DOCKER_BUILDKIT: '0',
      DOCKER_CONFIG: path.join(dir, 'config'),
    }
    const project = `setiitest${tag}`
    const compose = async (...args: string[]) => run('docker', ['compose', '-p', project, ...args], { cwd: proj, env })
    await compose('up', '-d', '--wait')
    expect((await compose('exec', '-T', 'app', 'cat', '/built.txt')).stdout.trim()).toBe('built')
    await expect(compose('exec', '-T', 'app', 'touch', '/src/written')).rejects.toThrow()
    await compose('down', '-v', '--rmi', 'local')
  }, 180_000)
})
