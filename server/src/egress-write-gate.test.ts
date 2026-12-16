import { createHash } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { EgressWrite, EgressWriteAnswer } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { BodyPlan } from './egress-body.js'
import { gateWrite, type WriteCheck } from './egress-write-gate.js'

const checked: EgressWrite[] = []
let verdict: EgressWriteAnswer = { allow: true }
let check: WriteCheck | undefined = async (write) => {
  checked.push(write)
  return Promise.resolve(verdict)
}

/** The body a request goes upstream with after the gate, as a test upstream would see it. */
async function sent(req: http.IncomingMessage, plan: BodyPlan): Promise<Buffer> {
  if (plan.kind === 'whole') {
    return plan.body
  }
  const chunks: Buffer[] = plan.kind === 'rest' ? [plan.head] : []
  for await (const chunk of req) {
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks)
}

const server = http.createServer((req, res) => {
  const host = req.headers['x-host'] as string
  void gateWrite({ target: { host, port: 443 }, req, res, plan: { kind: 'stream' } }, check, 30).then(async (plan) => {
    if (plan !== null) {
      res.end(await sent(req, plan))
    }
  })
})
let port = 0

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => {
  server.close()
})

let informed = 0

async function send(host: string, method: string, path: string, body = '') {
  return new Promise<{ status: number; reason: string; body: string }>((resolve, reject) => {
    const req = http.request({ port, method, path, headers: { 'x-host': host } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          reason: res.statusMessage ?? '',
          body: Buffer.concat(chunks).toString(),
        })
      })
    })
    req.on('information', () => {
      informed++
    })
    req.on('error', reject)
    req.end(body)
  })
}

describe('the proxy gate on GitHub writes', () => {
  it('lets reads and other hosts through without asking', async () => {
    checked.length = 0
    expect((await send('github.com', 'GET', '/a/b.git/info/refs?service=git-upload-pack')).status).toBe(200)
    expect((await send('example.com', 'POST', '/a', 'x')).body).toBe('x')
    const query = JSON.stringify({ query: '{ viewer { login } }' })
    expect((await send('api.github.com', 'POST', '/graphql', query)).body).toBe(query)
    expect(checked).toEqual([])
  })

  it('sends an allowed write with its body intact, a pack larger than what it reads included', async () => {
    checked.length = 0
    verdict = { allow: true }
    const line = `${'a'.repeat(40)} ${'b'.repeat(40)} refs/heads/feat/x\0 report-status agent=git/2.43.0\n`
    const head = `${(line.length + 4).toString(16).padStart(4, '0')}${line}0000`
    const pack = `${head}PACK${'z'.repeat(200 * 1024)}`
    const echoed = await send('github.com', 'POST', '/acme/web.git/git-receive-pack', pack)
    expect(echoed.body).toHaveLength(pack.length)
    expect(echoed.body).toBe(pack)
    expect(checked).toEqual([expect.objectContaining({ kind: 'push', repo: 'acme/web', refs: ['feat/x'] })])
  })

  it('names a body it read by its digest, and a write whose body it did not read by a value of its own', async () => {
    checked.length = 0
    verdict = { allow: true }
    const body = JSON.stringify({ query: 'mutation { addComment(input: {}) { clientMutationId } }' })
    await send('api.github.com', 'POST', '/graphql', body)
    await send('api.github.com', 'POST', '/graphql', body)
    await send('api.github.com', 'POST', '/repos/acme/web/issues', '{}')
    await send('api.github.com', 'POST', '/repos/acme/web/issues', '{}')
    const [first, second, issue, again] = checked.map((write) => write.digest)
    expect(first).toBe(createHash('sha256').update(body).digest('hex'))
    expect(second).toBe(first)
    expect(issue).not.toBe(again)
  })

  it("answers a held write with Seti's refusal and sends nothing on", async () => {
    verdict = { allow: false, status: 403, reason: 'Seti asked the user about this write', body: 'held' }
    const held = await send('api.github.com', 'PUT', '/repos/acme/web/pulls/1/merge', '{}')
    expect(held).toEqual({ status: 403, reason: 'Seti asked the user about this write', body: 'held' })
  })

  it('keeps a held client waiting with progress lines, then lets the write on once Seti allows it', async () => {
    informed = 0
    check = async () =>
      new Promise((resolve) => {
        setTimeout(() => {
          resolve({ allow: true })
        }, 200)
      })
    const merged = await send('api.github.com', 'PUT', '/repos/acme/web/pulls/1/merge', '{"merge_method":"squash"}')
    expect(merged).toMatchObject({ status: 200, body: '{"merge_method":"squash"}' })
    expect(informed).toBeGreaterThan(1)
  })

  it('refuses a write when Seti cannot say, and checks nothing when no credential goes on it', async () => {
    check = async () => Promise.reject(new Error('late'))
    const late = await send('api.github.com', 'POST', '/repos/acme/web/issues', '{}')
    expect(late.status).toBe(503)
    check = undefined
    expect((await send('api.github.com', 'POST', '/repos/acme/web/issues', '{}')).body).toBe('{}')
  })
})
