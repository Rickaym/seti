import {
  allowlistRefusal,
  applySuggestion,
  describeHostPattern,
  familyOf,
  hostFlags,
  hostPatternCaution,
  hostPatternMatches,
  patternSuggestions,
  requestHostPattern,
  sandboxPolicyInput,
  urlAllowed,
} from '@seti/shared'
import { describe, expect, it } from 'vitest'

const GITHUB_LOGS = 'productionresultssa{n}.blob.core.windows.net'

describe('hostPatternMatches', () => {
  it.each([
    [GITHUB_LOGS, 'productionresultssa8.blob.core.windows.net', true],
    [GITHUB_LOGS, 'productionresultssa19.blob.core.windows.net', true],
    [GITHUB_LOGS, 'PRODUCTIONRESULTSSA3.Blob.Core.Windows.Net', true],
    [GITHUB_LOGS, 'productionresultssa8.blob.core.windows.net.', true],
    [GITHUB_LOGS, 'productionresultssa.blob.core.windows.net', false],
    [GITHUB_LOGS, 'productionresultssax.blob.core.windows.net', false],
    [GITHUB_LOGS, 'productionresultssa8x.blob.core.windows.net', false],
    [GITHUB_LOGS, 'evil.productionresultssa8.blob.core.windows.net', false],
    [GITHUB_LOGS, 'productionresultssa8.blob.core.windows.net.evil.com', false],
    [GITHUB_LOGS, 'productionresultssa8-blob.core.windows.net', false],
    [GITHUB_LOGS, 'productionresultssa{n}.blob.core.windows.net', false],
    [GITHUB_LOGS, 'xn--productionresultssa8-v8f.blob.core.windows.net', false],
    ['api*.example.com', 'api-eu-1.example.com', true],
    ['api*.example.com', 'api.example.com', false],
    ['api*.example.com', 'api.eu.example.com', false],
    ['api*.example.com', 'apix.other.example.com', false],
    ['*-cdn.example.com', 'eu-cdn.example.com', true],
    ['{n}.example.com', '42.example.com', true],
    ['{n}.example.com', 'a42.example.com', false],
    ['*.example.com', 'a.b.example.com', true],
    ['*.example.com', 'example.com', false],
    ['*.0.0.1', '127.0.0.1', false],
    ['{n}.0.0.1', '127.0.0.1', false],
    ['example.com', 'example.com', true],
    ['example.com', 'www.example.com', false],
  ])('%s against %s is %s', (pattern, host, matches) => {
    expect(hostPatternMatches(pattern, host)).toBe(matches)
  })

  it('reads hosts as the proxy does: from the URL, its port explicit, never its path', () => {
    const allowed = [`${GITHUB_LOGS}:443`]
    expect(urlAllowed('https://productionresultssa8.blob.core.windows.net/logs', allowed)).toBe(true)
    expect(urlAllowed('https://productionresultssa8.blob.core.windows.net:8443/', allowed)).toBe(false)
    expect(urlAllowed('https://evil.com/productionresultssa8.blob.core.windows.net', allowed)).toBe(false)
    expect(urlAllowed('https://productionresultssa8.blob.core.windows.net@evil.com/', allowed)).toBe(false)
    const fullwidthEight = String.fromCodePoint(0xff18)
    const cyrillicA = String.fromCodePoint(0x430)
    expect(urlAllowed(`https://productionresultssa${fullwidthEight}.blob.core.windows.net/`, allowed)).toBe(true)
    expect(urlAllowed(`https://productionresultss${cyrillicA}8.blob.core.windows.net/`, allowed)).toBe(false)
    expect(urlAllowed('https://[::1]/', ['{n}.example.com'])).toBe(false)
  })
})

describe('what the allowlist takes', () => {
  it.each([
    ['*.blob.core.windows.net', 'any Azure storage account, including ones other people control'],
    ['{n}.blob.core.windows.net', 'any Azure storage account'],
    ['*.github.io:443', 'any GitHub Pages site'],
    ['foo*.com', 'Anyone can register a domain that fits foo*.com'],
    ['foo*.co.uk', 'Anyone can register a domain'],
    ['a.b*.example.com', 'Only the first part of a host'],
    ['a*b{n}.example.com', 'Use one * or {n}'],
  ])('refuses %s when it is added', (entry, refusal) => {
    expect(allowlistRefusal(entry)).toContain(refusal)
  })

  it('takes a named pattern, and keeps a saved *.suffix entry as it was', () => {
    expect(allowlistRefusal(`${GITHUB_LOGS}:443`)).toBeNull()
    expect(allowlistRefusal('*.githubusercontent.com')).toBeNull()
    const saved = { enabled: true, allowed_domains: ['*.github.io', `${GITHUB_LOGS}:443`], hidden_paths: [] }
    expect(sandboxPolicyInput.parse(saved).allowed_domains).toEqual(saved.allowed_domains)
    expect(sandboxPolicyInput.safeParse({ ...saved, allowed_domains: ['{n}.github.io'] }).success).toBe(false)
  })

  it('cautions in plain words where others can make a name that fits', () => {
    expect(hostPatternCaution(GITHUB_LOGS)).toBe(
      'Anyone can create an Azure storage account named to fit productionresultssa{n}, so this may reach ones other people control',
    )
    expect(hostPatternCaution('api*.example.com')).toBeNull()
    expect(describeHostPattern(GITHUB_LOGS)).toBe(
      'Hosts named productionresultssa then digits, under blob.core.windows.net',
    )
  })
})

describe('host requests with patterns', () => {
  it('lets an agent propose a pattern, flagged with what it covers and the caution', () => {
    expect(requestHostPattern.parse('ProductionResultsSA{N}.blob.core.windows.net')).toBe(GITHUB_LOGS)
    expect(hostFlags(GITHUB_LOGS)).toEqual([
      'Pattern: Hosts named productionresultssa then digits, under blob.core.windows.net',
      expect.stringContaining('Anyone can create an Azure storage account'),
    ])
    expect(requestHostPattern.safeParse('*.blob.core.windows.net').success).toBe(false)
    expect(requestHostPattern.safeParse('{n}.githubusercontent.com').success).toBe(false)
    expect(requestHostPattern.safeParse('build*.local').success).toBe(false)
  })

  it('knows the GitHub Actions log hosts as a family', () => {
    expect(familyOf('productionresultssa8.blob.core.windows.net')?.pattern).toBe(GITHUB_LOGS)
    expect(familyOf('mystorage.blob.core.windows.net')).toBeNull()
    expect(familyOf(GITHUB_LOGS)).toBeNull()
  })
})

describe('patternSuggestions', () => {
  const hosts = [1, 2, 3].map((n) => `productionresultssa${String(n)}.blob.core.windows.net:443`)

  it('offers one pattern for listed hosts of a family on the same port, in their place', () => {
    const entries = ['github.com', ...hosts, 'pypi.org', 'productionresultssa9.blob.core.windows.net']
    const [suggestion] = patternSuggestions(entries)
    expect(suggestion).toEqual({ entry: `${GITHUB_LOGS}:443`, replaces: hosts })
    expect(patternSuggestions(entries)).toHaveLength(1)
    expect(suggestion && applySuggestion(entries, suggestion)).toEqual([
      'github.com',
      `${GITHUB_LOGS}:443`,
      'pypi.org',
      'productionresultssa9.blob.core.windows.net',
    ])
  })

  it('offers nothing for one host, and drops hosts a listed pattern already covers', () => {
    expect(patternSuggestions(['github.com', hosts[0] ?? ''])).toEqual([])
    const listed = ['api*.example.com', 'api1.example.com']
    expect(patternSuggestions(listed)).toEqual([{ entry: 'api*.example.com', replaces: ['api1.example.com'] }])
  })
})
