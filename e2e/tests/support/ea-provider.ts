import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { APIRequestContext } from '@playwright/test'
import { expect } from './fixtures.js'

/** The key the fake provider takes; any other gets a 401 that echoes it, as some providers do. */
export const GOOD_KEY = 'e2e-provider-key-good'
export const BAD_KEY = 'e2e-provider-key-wrong'

export interface FakeProvider {
  /** The base URL the EA's provider form takes, on this machine over plain http. */
  baseUrl: string
  /** Each request's path and the key it carried. */
  calls: { path: string; key: string }[]
  close: () => Promise<void>
}

/** An OpenAI-compatible endpoint on this machine that answers one short reply to the right key. */
export async function fakeProvider(): Promise<FakeProvider> {
  const calls: FakeProvider['calls'] = []
  const server = http.createServer((req, res) => {
    const key = (req.headers.authorization ?? '').replace(/^Bearer /, '')
    calls.push({ path: req.url ?? '', key })
    req.resume()
    if (key !== GOOD_KEY) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: `Incorrect API key provided: ${key}` } }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'OK' } }] }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = String((server.address() as AddressInfo).port)
  return {
    baseUrl: `http://localhost:${port}/v1`,
    calls,
    close: async () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve()
        })
      }),
  }
}

/** Removes any provider a spec saved, so the EA goes back to its host file. */
export async function removeProvider(request: APIRequestContext): Promise<void> {
  expect((await request.delete('/api/ea/provider')).ok(), 'DELETE /api/ea/provider').toBe(true)
}
