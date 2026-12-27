import { createHash } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { EgressWrite, EgressWriteAnswer } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { BodyPlan } from './egress-body.js'
import type { GitHubLookup } from './egress-github-get.js'
import { UNNAMED_MERGE } from './egress-graphql.js'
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

/** What GitHub answers the write's own credential, by API path; anything else is not found. */
const github = new Map<string, unknown>()
/** The API paths the proxy asked GitHub about, in order. */
const asked: string[] = []
const lookup: GitHubLookup = {
  key: 'test',
  get: async (at) => {
    asked.push(at)
    const answer = github.get(at)
    return Promise.resolve(
      answer instanceof Error
        ? answer
        : { status: answer === undefined ? 404 : 200, body: Buffer.from(JSON.stringify(answer ?? {})) },
    )
  },
}

const server = http.createServer((req, res) => {
  const host = req.headers['x-host'] as string
  const gated = { target: { host, port: 443 }, req, res, plan: { kind: 'stream' } as const, lookup }
  void gateWrite(gated, check, 30).then(async (plan) => {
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

async function send(
  host: string,
  method: string,
  path: string,
  given: { body?: string; headers?: object } | string = '',
) {
  const { body = '', headers = {} } = typeof given === 'string' ? { body: given } : given
  return new Promise<{ status: number; reason: string; body: string }>((resolve, reject) => {
    const req = http.request({ port, method, path, headers: { 'x-host': host, ...headers } }, (res) => {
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

  it('reads the refs of a long push up to 1 MiB, and says a longer one may delete', async () => {
    checked.length = 0
    verdict = { allow: true }
    const pack = (count: number) => {
      const lines = Array.from({ length: count }, (_, i) => {
        const line = `${'a'.repeat(40)} ${(i === count - 1 ? '0' : 'b').repeat(40)} refs/heads/feat/${String(i)}\n`
        return `${(line.length + 4).toString(16).padStart(4, '0')}${line}`
      })
      return `${lines.join('')}0000PACK`
    }
    for (const count of [2000, 12_000]) {
      const body = pack(count)
      expect((await send('github.com', 'POST', '/acme/web.git/git-receive-pack', body)).body).toBe(body)
    }
    const [long, longer] = checked
    expect(long).toMatchObject({ danger: null, merge: UNNAMED_MERGE })
    expect(long?.refs[0]).toBe('delete feat/1999')
    expect(longer).toMatchObject({ refs: [], merge: UNNAMED_MERGE, danger: { kind: 'branch_delete', target: null } })
  })

  it('asks about a GraphQL write it did not read in full, too large or compressed, as a merge', async () => {
    checked.length = 0
    verdict = { allow: true }
    const merge = 'mutation($id: ID!) { mergePullRequest(input: {pullRequestId: $id}) { clientMutationId } }'
    const padded = JSON.stringify({ query: merge, variables: { id: 'PR_x', pad: 'p'.repeat(1_100_000) } })
    expect((await send('api.github.com', 'POST', '/graphql', padded)).body).toHaveLength(padded.length)
    await send('api.github.com', 'POST', '/graphql', {
      body: JSON.stringify({ query: merge }),
      headers: { 'content-encoding': 'gzip' },
    })
    expect(checked.map((write) => write.merge)).toEqual([UNNAMED_MERGE, UNNAMED_MERGE])
  })

  it('refuses a request that names another method, and asks Seti nothing', async () => {
    checked.length = 0
    for (const [at, headers] of [
      ['/repos/acme/web/pulls/1', { 'x-http-method-override': 'PUT' }],
      ['/repos/acme/web/pulls/1/merge?_method=PUT', {}],
    ] as const) {
      expect((await send('api.github.com', 'POST', at, { body: '{}', headers })).status, at).toBe(403)
    }
    const form = { 'content-type': 'application/x-www-form-urlencoded' }
    const overridden = { body: '_method=PUT', headers: form }
    expect((await send('api.github.com', 'POST', '/repos/acme/web/pulls/1/merge', overridden)).status).toBe(403)
    expect(checked).toEqual([])
    const curled = await send('api.github.com', 'POST', '/repos/acme/web/issues/1/comments', {
      body: '{}',
      headers: form,
    })
    expect(curled.body, 'JSON that curl -d sends as a form').toBe('{}')
    expect(checked).toHaveLength(1)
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

  it("tells Seti what GitHub says of a push's branches to the write's own credential", async () => {
    checked.length = 0
    verdict = { allow: true }
    github.clear()
    github.set('/repos/acme/web', { default_branch: 'main' })
    github.set('/repos/acme/web/branches/release/2.0', { name: 'release/2.0', protected: true })
    github.set('/repos/acme/web/rules/branches/staged', [{ type: 'pull_request' }])
    github.set('/repos/acme/web/rules/branches/checked', [{ type: 'deletion' }, { type: 'workflows' }])
    github.set('/repos/acme/web/rules/branches/new-rule', [{ type: 'a_rule_seti_does_not_know' }])
    github.set('/repos/acme/web/rules/branches/feat/x', [{ type: 'deletion' }, { type: 'non_fast_forward' }])
    github.set('/repos/acme/web/branches/odd', new Error('socket hang up'))
    const pkt = (ref: string) => {
      const line = `${'a'.repeat(40)} ${'b'.repeat(40)} refs/heads/${ref}\0 report-status\n`
      return `${(line.length + 4).toString(16).padStart(4, '0')}${line}`
    }
    const refs = ['feat/x', 'main', 'release/2.0', 'staged', 'odd', 'checked', 'new-rule']
    await send('github.com', 'POST', '/acme/web.git/git-receive-pack', `${refs.map(pkt).join('')}0000PACK`)
    expect(checked[0]?.bases).toEqual([
      { branch: 'feat/x', base: false },
      { branch: 'main', base: true },
      { branch: 'release/2.0', base: true },
      { branch: 'staged', base: true },
      { branch: 'odd', base: true },
      { branch: 'checked', base: true },
      { branch: 'new-rule', base: true },
    ])
    asked.length = 0
    await send('github.com', 'POST', '/acme/web.git/git-receive-pack', `${pkt('feat/x')}0000PACK`)
    expect(checked[1]?.bases).toEqual([{ branch: 'feat/x', base: false }])
    expect(asked, 'a plain branch is read once a while, not at every push').toEqual([])
    const autoMerging = '/repos/acme/web/pulls?state=open&per_page=30&head=acme%3Afeat%2Fx'
    github.set(autoMerging, [{ number: 3, auto_merge: { merge_method: 'squash' } }])
    const enable = 'mutation { enablePullRequestAutoMerge(input: {pullRequestId: "PR_x"}) { clientMutationId } }'
    await send('api.github.com', 'POST', '/graphql', JSON.stringify({ query: enable }))
    await send('github.com', 'POST', '/acme/web.git/git-receive-pack', `${pkt('feat/x')}0000PACK`)
    expect(checked[3]?.bases, 'the head of a PR set to auto-merge, at its next push').toEqual([
      { branch: 'feat/x', base: true },
    ])
    github.set('/repos/acme/web', new Error('timed out'))
    await send('github.com', 'POST', '/acme/web.git/git-receive-pack', `${pkt('feat/y')}0000PACK`)
    expect(checked[4]?.bases, 'no answer is not a known branch').toEqual([{ branch: 'feat/y', base: true }])
  })

  it("checks the pull requests of a fork's parent for auto-merge", async () => {
    checked.length = 0
    verdict = { allow: true }
    github.clear()
    github.set('/repos/me/web', { default_branch: 'main', fork: true, parent: { full_name: 'acme/web' } })
    github.set('/repos/acme/web/pulls?state=open&per_page=30&head=me%3Afix', [{ number: 9, auto_merge: {} }])
    const line = `${'a'.repeat(40)} ${'b'.repeat(40)} refs/heads/fix\0 report-status\n`
    await send(
      'github.com',
      'POST',
      '/me/web.git/git-receive-pack',
      `${(line.length + 4).toString(16).padStart(4, '0')}${line}0000PACK`,
    )
    expect(checked[0]?.bases).toEqual([{ branch: 'fix', base: true }])
  })

  it('holds an allowed merge to the head commit the user approved, or sends nothing when it cannot', async () => {
    const head = 'c0ffee0000000000000000000000000000000001'
    verdict = { allow: true, head }
    const rest = await send(
      'api.github.com',
      'PUT',
      '/repos/acme/web/pulls/1/merge',
      '{"merge_method":"squash","sha":"other"}',
    )
    expect(JSON.parse(rest.body)).toEqual({ merge_method: 'squash', sha: head })
    expect(JSON.parse((await send('api.github.com', 'PUT', '/repos/acme/web/pulls/1/merge')).body)).toEqual({
      sha: head,
    })
    const byInput = {
      query: 'mutation($input: MergePullRequestInput!) { mergePullRequest(input: $input) { clientMutationId } }',
      variables: { input: { pullRequestId: 'PR_x', mergeMethod: 'SQUASH' } },
    }
    const sentInput = JSON.parse((await send('api.github.com', 'POST', '/graphql', JSON.stringify(byInput))).body) as {
      variables: { input: unknown }
    }
    expect(sentInput.variables.input).toEqual({ pullRequestId: 'PR_x', mergeMethod: 'SQUASH', expectedHeadOid: head })
    const byOid = {
      query:
        'mutation($oid: GitObjectID) { mergePullRequest(input: {pullRequestId: "PR_x", expectedHeadOid: $oid}) { clientMutationId } }',
      variables: {},
    }
    const sentOid = JSON.parse((await send('api.github.com', 'POST', '/graphql', JSON.stringify(byOid))).body) as {
      variables: unknown
    }
    expect(sentOid.variables).toEqual({ oid: head })
    const inline = { query: 'mutation { mergePullRequest(input: {pullRequestId: "PR_x"}) { clientMutationId } }' }
    const unbound = await send('api.github.com', 'POST', '/graphql', JSON.stringify(inline))
    expect(unbound.status).toBe(409)
    expect(unbound.body).toMatch(/could not tie this merge to the commit/)
    verdict = { allow: true }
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
