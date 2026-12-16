import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import type { Upstream } from './egress-proxy.js'
import { loadSandboxCa } from './sandbox-ca.js'

/** The hosts the fake answers: GitHub's git and API hosts, and Slack's API. */
const FAKE_HOSTS = ['github.com', 'api.github.com', 'slack.com'] as const

/** One request the fake took, with the scheme of its Authorization header and never its value. */
interface SeenRequest {
  host: string
  method: string
  path: string
  auth: string
}

/** Answers git's smart HTTP on github.com with `git http-backend` over the bare repositories. */
function gitBackend(root: string, req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? '/', 'https://github.com')
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    GIT_PROJECT_ROOT: root,
    GIT_HTTP_EXPORT_ALL: '1',
    REMOTE_USER: 'proof',
    REQUEST_METHOD: req.method ?? 'GET',
    PATH_INFO: decodeURIComponent(url.pathname),
    QUERY_STRING: url.search.replace(/^\?/, ''),
    CONTENT_TYPE: req.headers['content-type'] ?? '',
    ...(req.headers['content-length'] === undefined ? {} : { CONTENT_LENGTH: req.headers['content-length'] }),
    ...(req.headers['content-encoding'] === undefined
      ? {}
      : { HTTP_CONTENT_ENCODING: req.headers['content-encoding'] }),
    ...(typeof req.headers['git-protocol'] === 'string' ? { GIT_PROTOCOL: req.headers['git-protocol'] } : {}),
  }
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- the test runs the git on PATH
  const child = spawn('git', ['http-backend'], { env, stdio: ['pipe', 'pipe', 'ignore'] })
  const chunks: Buffer[] = []
  child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
  child.on('close', () => {
    const out = Buffer.concat(chunks)
    const split = out.indexOf('\r\n\r\n')
    const end = split === -1 ? out.indexOf('\n\n') : split
    const gap = split === -1 ? 2 : 4
    const lines = out.subarray(0, Math.max(end, 0)).toString('utf8').split(/\r?\n/)
    const headers: Record<string, string> = {}
    let status = 200
    for (const line of lines) {
      const at = line.indexOf(':')
      const name = line.slice(0, at).trim().toLowerCase()
      const value = line.slice(at + 1).trim()
      if (name === 'status') {
        status = Number(value.split(' ')[0])
      } else if (name !== '') {
        headers[name] = value
      }
    }
    res.writeHead(status, headers)
    res.end(end === -1 ? out : out.subarray(end + gap))
  })
  req.pipe(child.stdin)
}

/** A bare repository `owner/name` under the fake's git root, to push to. */
export function bareRepository(root: string, slug: string): string {
  const dir = path.join(root, `${slug}.git`)
  fs.mkdirSync(dir, { recursive: true })
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- the test runs the git on PATH
  execFileSync('git', ['init', '--quiet', '--bare', dir])
  return dir
}

/**
 * A fake GitHub and Slack behind HTTPS signed by a CA of the test's own: github.com serves real
 * git pushes, the API and Slack answer every call with success. It records every request.
 */
/** GitHub's answers to the proxy's branch lookups: main is the default, nothing protected. */
function apiAnswer(method: string, at: string): [number, string] {
  if (method !== 'GET') {
    return [200, '{}']
  }
  if (/^\/repos\/[^/]+\/[^/]+$/.test(at)) {
    return [200, '{"default_branch":"main"}']
  }
  if (/^\/repos\/[^/]+\/[^/]+\/(?:rules\/branches\/|pulls\?)/.test(at)) {
    return [200, '[]']
  }
  return /^\/repos\/[^/]+\/[^/]+\/branches\//.test(at) ? [404, '{"message":"Branch not found"}'] : [200, '{}']
}

export async function startGitUpstream(dir: string) {
  const seen: SeenRequest[] = []
  const root = path.join(dir, 'git-root')
  fs.mkdirSync(root, { recursive: true })
  const ca = await loadSandboxCa(path.join(dir, 'git-ca'))
  await ca.cover([...FAKE_HOSTS])
  const contexts = new Map(
    await Promise.all(FAKE_HOSTS.map(async (host) => [host, await ca.contextFor(host)] as const)),
  )
  const server = https.createServer(
    {
      SNICallback: (name, done) => {
        done(null, contexts.get(name as (typeof FAKE_HOSTS)[number]))
      },
    },
    (req, res) => {
      const host = (req.headers.host ?? '').split(':')[0] ?? ''
      const auth = (req.headers.authorization ?? 'none').split(' ')[0] ?? 'none'
      seen.push({ host, method: req.method ?? '', path: req.url ?? '', auth })
      if (host === 'github.com') {
        gitBackend(root, req, res)
        return
      }
      req.resume()
      const [status, body] = host === 'slack.com' ? [200, '{"ok":true}'] : apiAnswer(req.method ?? '', req.url ?? '')
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(body)
    },
  )
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const caPem = fs.readFileSync(path.join(ca.publicDir, 'ca.pem'), 'utf8')
  return {
    seen,
    root,
    /** Routes the fake's hosts here and every other host through `rest`, trusting both CAs. */
    route: (rest: Upstream): Upstream => ({
      address: async (host, at) =>
        (FAKE_HOSTS as readonly string[]).includes(host) ? { host: '127.0.0.1', port } : rest.address(host, at),
      tls: { ...rest.tls, ca: [caPem, ...[rest.tls?.ca ?? []].flat()] },
    }),
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}
