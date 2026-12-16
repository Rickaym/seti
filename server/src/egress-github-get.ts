import { createHash } from 'node:crypto'
import https from 'node:https'
import type tls from 'node:tls'
import type { Target } from './egress-answers.js'

/** What GitHub's API answered a GET, or the error that kept it from answering. */
export type GitHubAnswer = { status: number; body: Buffer } | Error

/**
 * GETs from GitHub's API with the credential a write carries, as the proxy sends it, so Seti
 * reads what that credential sees. `key` names the credential without holding its value.
 */
export interface GitHubLookup {
  key: string
  get: (path: string) => Promise<GitHubAnswer>
}

/** Where the proxy's requests to a host go, as `EgressOptions.upstream` says. */
export interface Route {
  address: (host: string, port: number) => Promise<Target>
  tls?: tls.ConnectionOptions
}

const API = 'api.github.com'
const LOOKUP_MS = 5_000
const MAX_ANSWER = 256 * 1024

/** A GitHub API lookup with the outgoing request's own `authorization`, never shown or logged. */
export function githubLookup(route: Route, agent: https.Agent, authorization: string): GitHubLookup {
  const key = createHash('sha256').update(authorization).digest('hex').slice(0, 32)
  const get = async (path: string): Promise<GitHubAnswer> => {
    const address = await route
      .address(API, 443)
      .catch((e: unknown) => (e instanceof Error ? e : new Error('unreachable')))
    if (address instanceof Error) {
      return address
    }
    return new Promise((resolve) => {
      const headers = {
        host: API,
        authorization,
        accept: 'application/vnd.github+json',
        'user-agent': 'seti-egress-proxy',
        'x-github-api-version': '2022-11-28',
      }
      const options = { ...route.tls, host: address.host, port: address.port, servername: API }
      const req = https.request({ ...options, method: 'GET', path, headers, agent, timeout: LOOKUP_MS }, (res) => {
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > MAX_ANSWER) {
            req.destroy(new Error('GitHub answered at length'))
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) })
        })
        res.on('error', resolve)
      })
      req.on('timeout', () => {
        req.destroy(new Error('GitHub did not answer in time'))
      })
      req.on('error', resolve)
      req.end()
    })
  }
  return { key, get }
}
