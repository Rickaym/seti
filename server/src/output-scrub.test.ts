import { describe, expect, it } from 'vitest'
import { hiddenMark, scrubOutput, scrubOutputJson } from './output-scrub.js'
import { strongValue, VALUE_KIND, ValueMatcher } from './value-matcher.js'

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

const SECRET = hiddenMark(VALUE_KIND)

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

  it('hides exact values in their raw, base64, URL and JSON forms, naming no connection', () => {
    const password = `${DB_PASSWORD}/"x"`
    const values = new ValueMatcher([STRIPE_KEY, password])
    const text = [
      `key: ${STRIPE_KEY}`,
      `b64: ${Buffer.from(STRIPE_KEY).toString('base64url')}`,
      `url: https://db.test/?pw=${encodeURIComponent(password)}`,
      `json: ${JSON.stringify({ pw: password })}`,
    ].join('\n')
    const out = scrubOutput(text, values)
    expect(out.text).toBe(
      [`key: ${SECRET}`, `b64: ${SECRET}`, `url: https://db.test/?pw=${SECRET}`, `json: {"pw":"${SECRET}"}`].join('\n'),
    )
    expect(out.findings).toEqual([{ kind: VALUE_KIND, count: 4 }])
  })

  it('hides a known value whole before a shape rule could hide part of it', () => {
    const composite = `${GH_TOKEN}:Tail9-Secret-Part`
    const out = scrubOutput(`creds ${composite} end`, new ValueMatcher([composite]))
    expect(out.text).toBe(`creds ${SECRET} end`)
    expect(out.findings).toEqual([{ kind: VALUE_KIND, count: 1 }])
  })

  it('hides the private key of a key file, JSON-escaped as the file holds it', () => {
    const pem = [
      fake('-----BEGIN PRIVATE', ' KEY-----'),
      fake('MIIEvQIBADANBg', 'kqhkiG9w0BAQEFAASC'),
      fake('-----END PRIVATE', ' KEY-----'),
      '',
    ].join('\n')
    const values = new ValueMatcher([pem])
    const file = JSON.stringify({ type: 'service_account', private_key: pem, client_email: 'bot@example.test' })
    expect(scrubOutput(file, values).text).toBe(
      `{"type":"service_account","private_key":"${SECRET}","client_email":"bot@example.test"}`,
    )
  })

  it('never hides a full Seti placeholder, even one a value or rule would match', () => {
    const values = new ValueMatcher([PLACEHOLDER.slice(12, 44)])
    const text = `curl -H "Authorization: Bearer ${PLACEHOLDER}" https://api.example.com\nKEY=${PLACEHOLDER}`
    expect(scrubOutput(text, values)).toEqual({ text, findings: [] })
  })

  it('does not let a marker or a placeholder prefix shield the secret after it', () => {
    const secret = fake('Pw', '9xQ2vL7mN4kR8sT1')
    for (const line of [
      `API_KEY="[hidden by Seti: x] ${secret}"`,
      `API_KEY=seti-secret-${secret}`,
      `curl -H "X-Api-Key: [hidden by Seti: x] ${secret}" https://api.example.com`,
    ]) {
      expect(scrubOutput(line, NONE).text, line).not.toContain(secret)
    }
  })

  it('matches only strong values, so a weak one cannot be confirmed by guessing', () => {
    for (const weak of ['hunter2hunter2', 'correcthorsebatterystaple', 'Aaaaaaaaaaaaaaa1', '0123456789abcdef']) {
      expect(strongValue(weak), weak).toBe(false)
    }
    for (const strong of [STRIPE_KEY, fake('0f1e2d3c', '4b5a6978', '0f1e2d3c'), fake('Corr3ct', 'Horse9Batt')]) {
      expect(strongValue(strong), strong).toBe(true)
    }
    const values = new ValueMatcher(['hunter2hunter2'])
    expect(values.empty).toBe(true)
    expect(scrubOutput('pw hunter2hunter2', values).text).toBe('pw hunter2hunter2')
  })

  it('hides overlapping values as one span', () => {
    const one = 'abcdefGH12345678'
    const two = 'GH12345678ijklMN'
    const values = new ValueMatcher([one, two])
    expect(scrubOutput('[abcdefGH12345678ijklMN]', values).text).toBe(`[${SECRET}]`)
    expect(scrubOutput(`${one} ${two}`, values).text).toBe(`${SECRET} ${SECRET}`)
  })
})

describe('scrubOutputJson', () => {
  it('scrubs the text of an MCP result, keeps its shape and leaves image data alone', () => {
    const image = Buffer.from(GH_TOKEN).toString('base64')
    const values = new ValueMatcher([STRIPE_KEY])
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
        { type: 'text', text: `found ${SECRET} in config` },
        { type: 'image', data: image, mimeType: 'image/png' },
      ],
      isError: false,
    })
    expect(findings).toEqual([{ kind: VALUE_KIND, count: 1 }])
    const clean = { content: [{ type: 'text', text: 'nothing here' }] }
    expect(scrubOutputJson(clean, values).value).toBe(clean)
  })
})

/** The fastest of a few runs, in milliseconds, so one slow run does not decide a ratio. */
function fastest(run: () => void): number {
  let best = Number.POSITIVE_INFINITY
  for (let i = 0; i < 3; i += 1) {
    const started = performance.now()
    run()
    best = Math.min(best, performance.now() - started)
  }
  return best
}

describe('exact matching at scale', () => {
  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const randomValue = (seed: number) =>
    Array.from({ length: 40 }, (_, i) => ALPHABET[(seed * 7919 + i * 104729) % 62]).join('') + String(seed)

  it('scales linearly with thousands of values over megabytes of text', () => {
    const values = new ValueMatcher(Array.from({ length: 3000 }, (_, i) => randomValue(i)))
    const text = `${DIFF}\n${LOG}\n`.repeat(600)
    const out = scrubOutput(`${text}${randomValue(1234)}\n`, values)
    expect(out.findings).toEqual([{ kind: VALUE_KIND, count: 1 }])
    expect(out.text.startsWith(text)).toBe(true)
    const once = fastest(() => scrubOutput(text, values))
    const twice = fastest(() => scrubOutput(text + text, values))
    expect(twice).toBeLessThan(once * 3)
  })

  it('scales linearly on text built to defeat naive matching', () => {
    const unit = 'aB3$cD4%'
    const values = new ValueMatcher([`${unit.repeat(500)}Z`])
    const text = unit.repeat(125_000)
    expect(scrubOutput(text, values).findings).toEqual([])
    const once = fastest(() => scrubOutput(text, values))
    const twice = fastest(() => scrubOutput(text + text, values))
    expect(twice).toBeLessThan(once * 3)
  })
})
