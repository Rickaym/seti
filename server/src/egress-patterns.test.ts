import { describe, expect, it } from 'vitest'
import { openHost, type EgressCredentials } from './egress-hosts.js'
import { outgoingRequest } from './egress-outgoing.js'
import { ruleCovers, type EgressRule } from './egress-rules.js'

const GITHUB_LOGS = 'productionresultssa{n}.blob.core.windows.net:443'
const allowed = async () => Promise.resolve([GITHUB_LOGS, 'api*.example.com:443'])
const none = async () => Promise.resolve(null)
const credentials: EgressCredentials = { claude: none, github: none, connector: none }

/** A connection on its one exact host, as a credential carries it. */
const connection: EgressRule = {
  hosts: ['api.example.com'],
  port: 443,
  header: 'authorization',
  source: 'connection EXAMPLE_KEY',
  via: 'connection:test',
  value: async () => Promise.resolve('Bearer connection-value'),
}

describe('the proxy with host patterns', () => {
  it.each([
    ['productionresultssa8.blob.core.windows.net', 443, true],
    ['productionresultssa21.blob.core.windows.net', 443, true],
    ['productionresultssa8.blob.core.windows.net', 80, false],
    ['other.blob.core.windows.net', 443, false],
    ['productionresultssa8.blob.core.windows.net.evil.test', 443, false],
    ['api-eu.example.com', 443, true],
    ['api.example.com', 443, false],
  ])('opens %s:%d only when a pattern covers it: %s', async (host, port, open) => {
    expect((await openHost({ host, port }, { allowed })) === 'allowlist').toBe(open)
  })

  it('never adds a connection value on a host only a pattern opened', async () => {
    const keyed = { path: '/v1/data', headers: { authorization: 'Bearer sandbox-own' }, swapped: [] }
    const send = async (host: string) => {
      const rules = [connection].filter((rule) => ruleCovers(rule, host, 443))
      return outgoingRequest({ host, port: 443 }, keyed, { credentials, allowed, rules })
    }
    for (const host of ['api-eu.example.com', 'productionresultssa8.blob.core.windows.net']) {
      expect(ruleCovers(connection, host, 443)).toBe(false)
      const sent = await send(host)
      expect(sent?.applied).toEqual([])
      expect(sent?.headers.authorization).not.toContain('connection-value')
    }
    expect((await send('api.example.com'))?.headers.authorization).toBe('Bearer connection-value')
  })
})
