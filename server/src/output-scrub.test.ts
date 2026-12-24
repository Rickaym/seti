import { describe, expect, it } from 'vitest'
import { hiddenMark, scrubOutput, scrubOutputJson } from './output-scrub.js'
import { MIN_VALUE_LENGTH, ValueMatcher } from './value-matcher.js'

/** Fake credentials are assembled at run time, so secret scanners do not flag this file. */
const fake = (...parts: string[]) => parts.join('')

const NONE = new ValueMatcher([])
const GH_TOKEN = fake('ghp_', 'Zx9Yw8Vu7T'.repeat(4))
const STRIPE_KEY = fake('rk_', 'test_', 'Qa1Ws2Ed3Rf4Tg5Yh6')
const PLACEHOLDER = fake('seti-secret-', 'stripe-', 'fedcba9876543210'.repeat(2))
const DB_PASSWORD = fake('Corr3ct', 'Horse9Battery')

const DIFF = [
  'diff --git a/server/src/billing.ts b/server/src/billing.ts',
  'index 3f2a1b0..9c8d7e6 100644',
  '--- a/server/src/billing.ts',
  '+++ b/server/src/billing.ts',
  '@@ -12,9 +12,12 @@ export class Billing {',
  '-  get(key: string) {',
  '-    return this.cache.get(key)',
  '+  get(key: string): Invoice | undefined {',
  '+    const token = this.tokens.current()',
  '+    const apiKey = process.env.STRIPE_API_KEY ?? ""',
  '+    return this.cache.get(`${key}:${token.id}`)',
  '   }',
  '+  const secret = await vault.read("billing/secret")',
  '+  headers.Authorization = `Bearer ${session.accessToken}`',
  '   // [redacted] fields are dropped before logging',
].join('\n')

const LOG = [
  '2026-12-24T09:14:03.112Z INFO  server listening on http://127.0.0.1:4100',
  '2026-12-24T09:14:05.871Z WARN  retrying job 42 (attempt 2 of 5) after 503',
  'npm_package_version=3.2.1',
  'npm_config_registry=https://registry.npmjs.org/',
  'PATH=/usr/local/bin:/usr/bin:/bin',
  'GIT_AUTHOR_NAME=Dev Example',
  `STRIPE_API_KEY=${PLACEHOLDER}`,
  'sha256:4b825dc642cb6eb9a060e54bf8d69288fbee4904  web/dist/app.js',
  'commit 9fceb02d0ae598e95dc970b74767f19372d61af8',
].join('\n')

describe('scrubOutput', () => {
  it('leaves code, diffs and ordinary logs exactly as they are', () => {
    for (const text of [DIFF, LOG]) {
      expect(scrubOutput(text, NONE)).toEqual({ text, findings: [] })
    }
  })

  it('hides tokens by their shape with a marker that names the kind', () => {
    const out = scrubOutput(`export GITHUB_TOKEN=${GH_TOKEN}\nok`, NONE)
    expect(out.text).toBe('export GITHUB_TOKEN=[hidden by Seti: access token]\nok')
    expect(out.findings).toEqual([{ kind: 'access token', count: 1 }])
    expect(JSON.stringify(out.findings)).not.toContain(GH_TOKEN)
  })

  it('hides temporary AWS credentials as aws configure export-credentials prints them', () => {
    const json = JSON.stringify({
      Version: 1,
      AccessKeyId: fake('ASIA', 'ZXCVBNMASD', 'FGHJKL'),
      SecretAccessKey: fake('aB3dE6gH9jK2', 'mN5pQ8sT1vW4yZ7bC0eF', '3hJ6kL9n'),
      SessionToken: fake('IQoJb3JpZ2lu', 'X2VjEXAMPLE'.repeat(12)),
    })
    const { text, findings } = scrubOutput(json, NONE)
    expect(text).toBe(
      '{"Version":1,"AccessKeyId":"[hidden by Seti: AWS access key]",' +
        '"SecretAccessKey":"[hidden by Seti: AWS secret key]",' +
        '"SessionToken":"[hidden by Seti: AWS session token]"}',
    )
    expect(findings.map((each) => each.kind).sort((a, b) => a.localeCompare(b, 'en'))).toEqual([
      'AWS access key',
      'AWS secret key',
      'AWS session token',
    ])
  })

  it('hides exact values in their raw, base64, URL and JSON forms', () => {
    const password = `${DB_PASSWORD}/"x"`
    const values = new ValueMatcher([
      { value: STRIPE_KEY, kind: 'stripe key' },
      { value: password, kind: 'db password' },
    ])
    const text = [
      `key: ${STRIPE_KEY}`,
      `b64: ${Buffer.from(STRIPE_KEY).toString('base64url')}`,
      `url: https://db.test/?pw=${encodeURIComponent(password)}`,
      `json: ${JSON.stringify({ pw: password })}`,
    ].join('\n')
    const out = scrubOutput(text, values)
    expect(out.text).toBe(
      [
        'key: [hidden by Seti: stripe key]',
        'b64: [hidden by Seti: stripe key]',
        'url: https://db.test/?pw=[hidden by Seti: db password]',
        'json: {"pw":"[hidden by Seti: db password]"}',
      ].join('\n'),
    )
    expect(out.findings).toEqual([
      { kind: 'stripe key', count: 2 },
      { kind: 'db password', count: 2 },
    ])
  })

  it('never hides a Seti placeholder, even one a value or rule would match', () => {
    const values = new ValueMatcher([{ value: PLACEHOLDER.slice(12, 40), kind: 'odd' }])
    const text = `curl -H "Authorization: Bearer ${PLACEHOLDER}" https://api.example.com\nKEY=${PLACEHOLDER}`
    expect(scrubOutput(text, values)).toEqual({ text, findings: [] })
  })

  it('ignores values too short to match safely', () => {
    const short = 'x'.repeat(MIN_VALUE_LENGTH - 1)
    const values = new ValueMatcher([{ value: short, kind: 'short' }])
    expect(values.empty).toBe(true)
    expect(scrubOutput(`value ${short} here`, values).text).toBe(`value ${short} here`)
  })

  it('hides overlapping values as one span', () => {
    const values = new ValueMatcher([
      { value: 'abcdefgh12', kind: 'one' },
      { value: 'gh12345678', kind: 'two' },
    ])
    expect(scrubOutput('[abcdefgh12345678]', values).text).toBe(`[${hiddenMark('one')}]`)
    expect(scrubOutput('abcdefgh12 gh12345678', values).text).toBe(`${hiddenMark('one')} ${hiddenMark('two')}`)
  })
})

describe('scrubOutputJson', () => {
  it('scrubs the text of an MCP result, keeps its shape and leaves image data alone', () => {
    const image = Buffer.from(GH_TOKEN).toString('base64')
    const values = new ValueMatcher([{ value: STRIPE_KEY, kind: 'stripe key' }])
    const result = {
      content: [
        { type: 'text', text: `found ${STRIPE_KEY} in config` },
        { type: 'image', data: image, mimeType: 'image/png' },
      ],
      isError: false,
    }
    const { value, findings } = scrubOutputJson(result, values)
    expect(value).toEqual({
      content: [
        { type: 'text', text: 'found [hidden by Seti: stripe key] in config' },
        { type: 'image', data: image, mimeType: 'image/png' },
      ],
      isError: false,
    })
    expect(findings).toEqual([{ kind: 'stripe key', count: 1 }])
    const clean = { content: [{ type: 'text', text: 'nothing here' }] }
    expect(scrubOutputJson(clean, values).value).toBe(clean)
  })
})

describe('exact matching at scale', () => {
  const randomValue = (seed: number) =>
    Array.from(
      { length: 40 },
      (_, i) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[(seed * 7919 + i * 104729) % 62],
    ).join('') + String(seed)

  it('stays linear with thousands of values over megabytes of text', () => {
    const values = new ValueMatcher(Array.from({ length: 3000 }, (_, i) => ({ value: randomValue(i), kind: 'key' })))
    const text = `${DIFF}\n${LOG}\n`.repeat(1100)
    const planted = `${text}${randomValue(1234)}\n`
    const started = performance.now()
    const out = scrubOutput(planted, values)
    const took = performance.now() - started
    expect(out.findings).toEqual([{ kind: 'key', count: 1 }])
    expect(out.text.startsWith(text)).toBe(true)
    expect(took).toBeLessThan(5000)
  })

  it('stays linear on text built to defeat naive matching', () => {
    const values = new ValueMatcher([{ value: `${'a'.repeat(4000)}b`, kind: 'long' }])
    const started = performance.now()
    expect(scrubOutput('a'.repeat(2_000_000), values).findings).toEqual([])
    expect(performance.now() - started).toBeLessThan(5000)
  })
})
