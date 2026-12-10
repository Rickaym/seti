import { describe, expect, it } from 'vitest'
import { urlSecret } from './mcp-url-secret.js'

const RANDOM = ['q7Hk29', 'xLmP4v', 'R8sT1w', 'Z6yB3n'].join('')

describe('urlSecret', () => {
  it('passes a URL without a query, and a query of plain options', () => {
    expect(urlSecret('https://staging.example.com/api/mcp')).toBeNull()
    expect(urlSecret('https://staging.example.com/api/mcp?mode=compact')).toBeNull()
    expect(urlSecret('https://mcp.example.com/mcp?mode=compact&lang=en&limit=50&workspace=team-one')).toBeNull()
  })

  it('refuses a parameter whose name says it carries a credential, naming only the parameter', () => {
    const cases = [
      ['api_key', 'abc'],
      ['apiKey', 'abc'],
      ['token', 'abc'],
      ['access_token', 'abc'],
      ['secret', 'abc'],
      ['auth', 'abc'],
      ['password', 'abc'],
      ['sig', 'abc'],
      ['X-Amz-Signature', 'abc'],
    ]
    for (const [name, value] of cases) {
      const reason = urlSecret(`https://mcp.example.com/mcp?mode=compact&${String(name)}=${String(value)}`)
      expect(reason).toBe(`the query parameter ${String(name)} in its URL can carry a key`)
    }
  })

  it('refuses a high-entropy or credential-shaped value under a plain name, without the value', () => {
    const random = urlSecret(`https://mcp.example.com/mcp?workspace=${RANDOM}`)
    expect(random).toBe('the value of the query parameter workspace in its URL looks like a key')
    const github = urlSecret(`https://mcp.example.com/mcp?u=ghp_${'a1'.repeat(10)}`)
    expect(github).toBe('the value of the query parameter u in its URL looks like a key')
    expect(`${String(random)} ${String(github)}`).not.toMatch(new RegExp(`${RANDOM}|ghp_`))
  })

  it('never repeats a parameter name that is itself a key', () => {
    const reason = urlSecret(`https://mcp.example.com/mcp?${RANDOM}`)
    expect(reason).toBe('a query parameter name in its URL looks like a key')
  })

  it('refuses a user name or password in the URL', () => {
    expect(urlSecret('https://me:pw@mcp.example.com/mcp')).toBe('its URL holds a user name or password')
  })
})
