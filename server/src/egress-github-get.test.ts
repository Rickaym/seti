import fs from 'node:fs'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { githubLookup } from './egress-github-get.js'
import { loadSandboxCa } from './sandbox-ca.js'

const TOKEN = ['github', 'pat', 'lookup0789'].join('_')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-github-get-'))
const seen: { path: string; host: string; authorization: string }[] = []
let server: https.Server
let caPem = ''
let port = 0

beforeAll(async () => {
  const ca = await loadSandboxCa(path.join(dir, 'ca'))
  await ca.cover(['api.github.com'])
  caPem = fs.readFileSync(path.join(ca.publicDir, 'ca.pem'), 'utf8')
  server = https.createServer(
    {
      SNICallback: (name, done) => {
        ca.contextFor(name).then(
          (context) => {
            done(null, context)
          },
          (e: unknown) => {
            done(e instanceof Error ? e : new Error(String(e)))
          },
        )
      },
    },
    (req, res) => {
      seen.push({ path: req.url ?? '', host: req.headers.host ?? '', authorization: req.headers.authorization ?? '' })
      res.writeHead(req.url === '/repos/acme/web' ? 200 : 404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ default_branch: 'main' }))
    },
  )
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})

afterAll(() => {
  server.closeAllConnections()
  server.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe("a GitHub lookup with the write's own credential", () => {
  it('asks api.github.com with that credential, names it by a hash, and gives no answer when GitHub gives none', async () => {
    const route = { address: async () => Promise.resolve({ host: '127.0.0.1', port }), tls: { ca: caPem } }
    const lookup = githubLookup(route, new https.Agent(), `Bearer ${TOKEN}`)
    expect(lookup.key).not.toContain(TOKEN)
    const answer = await lookup.get('/repos/acme/web')
    expect(answer).toMatchObject({ status: 200 })
    expect(answer instanceof Error ? '' : answer.body.toString()).toContain('main')
    expect(seen[0]).toEqual({ path: '/repos/acme/web', host: 'api.github.com', authorization: `Bearer ${TOKEN}` })
    expect(await lookup.get('/repos/acme/other')).toMatchObject({ status: 404 })
    const refused = githubLookup({ address: async () => Promise.reject(new Error('no route')) }, new https.Agent(), 'x')
    expect(await refused.get('/repos/acme/web')).toBeInstanceOf(Error)
  })
})
