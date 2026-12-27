import { describe, expect, it } from 'vitest'
import {
  credentialFindings,
  MAX_LONG_DETAIL_TEXT,
  MAX_SUMMARY,
  redactCredentials,
  redactSecrets,
  scrubDetail,
  scrubInput,
  scrubSummary,
  scrubValue,
} from './scrub.js'

describe('redactSecrets', () => {
  it.each([
    ['curl -H "Authorization: Bearer abc.def.ghi" https://api.example.com', 'Authorization: [redacted]'],
    ['curl -H "authorization: token ghp_abc" x', 'authorization: [redacted]'],
    ['http x.test "Bearer abcdef123456"', 'Bearer [redacted]'],
    ['stripe --api sk_live_1234567890abcdef', 'stripe --api [redacted]'],
    ['git push https://ada:hunter2@github.com/acme/app.git', 'https://[redacted]@github.com/acme/app.git'],
    ['echo ghp_1234567890abcdefABCDEF', 'echo [redacted]'],
    ['GH=github_pat_11ABCDEFG0123456789_abcdef', '[redacted]'],
    ['export KEY=sk-ant-api03-abcdefghijklmnop', '[redacted]'],
    ['slack xoxb-1234-5678-abcdefgh', 'slack [redacted]'],
    ['aws AKIAABCDEFGHIJKLMNOP s3 ls', 'aws [redacted] s3 ls'],
    ['webhook secret whsec_abcdefghijkl', 'webhook secret [redacted]'],
    ['jwt eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxwRJSMeKKF2QT4', 'jwt [redacted]'],
    ['deploy --token abc123 --env prod', '--token [redacted] --env prod'],
    ['mysql --password=s3cret -u root', '--password=[redacted] -u root'],
    ['curl "https://x.test/?api_key=abcd&q=1"', 'api_key=[redacted]&q=1'],
    ['GITHUB_TOKEN=abc123 gh pr create', 'GITHUB_TOKEN=[redacted] gh pr create'],
    ['{"password": "pw", "user": "me"}', '"password": [redacted], "user": "me"'],
    ['curl -H "X-Api-Key: abc123" x', 'X-Api-Key: [redacted]'],
    ['curl -u ada:hunter2 https://x.test', 'curl -u [redacted] https://x.test'],
    ['curl -fsSu "ada:hunter2 x" https://x.test', '-fsSu [redacted] https://x.test'],
    ["curl 'https://x.test/?a=1&b=2' --user=ada:hunter2", '--user=[redacted]'],
    ['DB_PASS=hunter2 ./migrate', 'DB_PASS=[redacted] ./migrate'],
    ['PASS="hunter2 x" ./run', 'PASS=[redacted] ./run'],
    ['mysql -u root -phunter2 shop', 'mysql -u root -p[redacted] shop'],
    ["mysqldump -p'hunter2 x' shop", '-p[redacted] shop'],
    ['curl "https://x.test/a?sv=1&sig=hunter2%2Bx%3D&se=2"', '&sig=[redacted]&se=2'],
    ['curl "https://x.test/a?X-Amz-Signature=hunter2"', '?X-Amz-Signature=[redacted]"'],
    ['{"pwd": "hunter2", "user": "me"}', '"pwd": [redacted], "user": "me"'],
  ])('redacts %s', (input, expected) => {
    const out = redactSecrets(input)
    expect(out).toContain(expected)
    expect(out).not.toMatch(/hunter2|ghp_1234|sk-ant|sk_live|xoxb-1234|AKIAABCD|whsec_|s3cret|abc123|abcd&|abcdef123/)
  })

  it.each([
    'git push origin feat/audit-log',
    'gh pr create --fill --base dev',
    'kubectl apply -f deploy.yaml',
    '{"pwd": "/home/ada/web"}',
    'PWD=/srv/app OLDPWD=/srv ./run',
    'mkdir -p src/app && curl -o out.txt https://x.test:8443/a',
    'mysql -P 3306 -p shop',
    'sort -u names:all.txt',
  ])('leaves ordinary commands alone: %s', (command) => {
    expect(redactSecrets(command)).toBe(command)
  })
})

describe('the passwords a command line holds', () => {
  it.each([' -u a:b', ' -px', ' -', 'a_pass=', '&sig=x', 'pwd: '])('are found fast in long text of "%s"', (part) => {
    const started = performance.now()
    redactSecrets(part.repeat(Math.ceil(200_000 / part.length)))
    expect(performance.now() - started).toBeLessThan(2000)
  })
})

describe('scrubSummary', () => {
  it('folds whitespace into one line', () => {
    expect(scrubSummary('  git push \n  origin\tmain  ')).toBe('git push origin main')
  })

  it('truncates long text with an ASCII ellipsis', () => {
    const out = scrubSummary('x'.repeat(1000))
    expect(out).toHaveLength(MAX_SUMMARY)
    expect(out.endsWith('...')).toBe(true)
  })

  it('redacts before truncating so a cut never leaks a token prefix', () => {
    const out = scrubSummary(`${'a '.repeat(140)}ghp_abcdefghijklmnopqrstuvwxyz0123456789`)
    expect(out).not.toContain('ghp_')
  })
})

describe('scrubDetail', () => {
  it('scrubs strings and string lists and keeps other values', () => {
    const detail = scrubDetail({
      command: 'curl -H "Authorization: Bearer abc"',
      names: ['ok', 'token=abc'],
      count: 3,
      flag: true,
      none: null,
    })
    expect(detail).toEqual({
      command: 'curl -H "Authorization: [redacted]"',
      names: ['ok', 'token=[redacted]'],
      count: 3,
      flag: true,
      none: null,
    })
  })
})

describe('scrubDetail long fields', () => {
  it('keeps named fields multi-line and longer, still redacted', () => {
    const text = `line one\n${'x'.repeat(1000)}\nkey ghp_abcdefghijklmnop1234`
    const detail = scrubDetail({ text, other: text }, ['text'])
    expect(detail.text).toBe(`line one\n${'x'.repeat(1000)}\nkey [redacted]`)
    expect(String(detail.other)).toHaveLength(500)
    expect(String(detail.other)).not.toContain('\n')
  })

  it('cuts named fields at the long limit', () => {
    expect(String(scrubDetail({ text: 'y'.repeat(9000) }, ['text']).text)).toHaveLength(MAX_LONG_DETAIL_TEXT)
  })
})

describe('scrubInput', () => {
  it('blanks secret-named strings and redacts secret-looking text at any depth', () => {
    expect(
      scrubInput({
        channel: 'C1',
        client_secret: 'abc',
        headers: [{ Authorization: 'Basic abc' }],
        retries: 3,
        nested: { note: 'use sk-ant-api03-abcdefghijklmnop' },
      }),
    ).toEqual({
      channel: 'C1',
      client_secret: '[redacted]',
      headers: [{ Authorization: '[redacted]' }],
      retries: 3,
      nested: { note: 'use [redacted]' },
    })
  })
})

describe('credentialFindings', () => {
  const token = `ghp_${'a1B2c3D4'.repeat(5)}`
  const key = ['-----BEGIN OPENSSH PRIVATE KEY-----', 'b3BlbnNzaC1rZXk=', '-----END OPENSSH PRIVATE KEY-----']

  it('names the line and kind of each credential, never its value', () => {
    const text = [
      'plain prose about tokens and keys',
      `export GITHUB_TOKEN=${token}`,
      ...key,
      'AWS_SECRET_ACCESS_KEY="wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"',
      'curl https://deploy:hunter2hunter2@example.com/',
      'API_KEY=$API_KEY',
    ].join('\n')
    const findings = credentialFindings(text)
    expect(findings).toEqual([
      { line: 2, kind: 'access token' },
      { line: 2, kind: 'secret in an env line' },
      { line: 3, kind: 'private key' },
      { line: 6, kind: 'AWS secret key' },
      { line: 6, kind: 'secret in an env line' },
      { line: 7, kind: 'password in a URL' },
    ])
    expect(JSON.stringify(findings)).not.toContain(token)
  })

  it('agrees with redactCredentials on whether text holds a credential', () => {
    for (const text of ['nothing here', `token ${token}`, key.join('\n'), 'PASSWORD=correcthorse', 'name = value']) {
      expect(credentialFindings(text).length > 0, text).toBe(redactCredentials(text) !== text)
    }
  })

  it('flags a private key cut short', () => {
    expect(credentialFindings('x\n-----BEGIN RSA PRIVATE KEY-----\nMIIE')).toEqual([{ line: 2, kind: 'private key' }])
  })
})

describe('Google OAuth tokens', () => {
  const access = ['ya29', `a0Ad${'Xy7_kQ-9'.repeat(6)}`, 'Zb'].join('.')
  const tail = `0g${'Rt4-Wm_8'.repeat(9)}`
  const refresh = ['1', '', tail].join('/')
  const encoded = ['1', '2F', `2F${tail}`].join('%')

  it.each([
    ['an access token in prose', `token is ${access} now`, access],
    ['an access token in JSON', JSON.stringify({ accessToken: access }), access],
    ['a raw refresh token after a plain key', `g: ${refresh}`, refresh],
    ['a percent-encoded refresh token in a form body', `state=xyz&g=${encoded}&scope=openid`, tail],
    ['a refresh token in JSON', JSON.stringify({ refresh }), refresh],
  ])('redacts %s in both rule sets', (_name, text, secret) => {
    expect(redactCredentials(text)).not.toContain(secret)
    expect(redactSecrets(text)).not.toContain(secret)
    expect(redactCredentials(text)).toContain('[redacted]')
  })

  it('keeps the form body readable around a percent-encoded token', () => {
    expect(redactSecrets(`state=xyz&g=${encoded}&scope=openid`)).toBe('state=xyz&g=[redacted]&scope=openid')
  })

  it('leaves a sentence ending after an access token its period', () => {
    expect(redactCredentials(`The token was ${access}.`)).toBe('The token was [redacted].')
  })

  it('names each kind and leaves look-alikes alone', () => {
    expect(credentialFindings(`a ${access}\nb ${refresh}\nc ${encoded}`)).toEqual([
      { line: 1, kind: 'Google access token' },
      { line: 2, kind: 'Google refresh token' },
      { line: 3, kind: 'Google refresh token' },
    ])
    for (const text of [
      'x = 1//2',
      'chunk = total_items_in_the_queue_for_this_run * 1//number_of_workers_available_on_this_host_now',
      '// 1//2026-12-24-notes-about-the-release-and-the-migration-order-for-the-next-run',
      'see https://1//short',
      'ya29.short',
      'http://example.com/1//path',
    ]) {
      expect(redactCredentials(text), text).toBe(text)
      expect(redactSecrets(text), text).toBe(text)
    }
  })

  it('stays linear on long runs of token characters', () => {
    const runs = (n: number) =>
      `ya29.${'a'.repeat(30)}${'.a'.repeat(n)} 1//0${'b-'.repeat(n)} ya29.${'a.'.repeat(n)} ${'1//0b ya29.a '.repeat(n / 4)}`
    const both = (text: string) => () => {
      expect(redactCredentials(text)).toContain('[redacted]')
      expect(redactSecrets(text)).toContain('[redacted]')
    }
    const once = fastest(both(runs(3_000)))
    const twice = fastest(both(runs(6_000)))
    expect(twice).toBeLessThan(once * 3)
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

describe('session material', () => {
  const b64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const jwt = [
    b64url({ alg: 'HS256', typ: 'JWT' }),
    b64url({ sub: 'test-user', role: 'authenticated' }),
    'c2lnbmF0dXJlLWZvci10ZXN0',
  ].join('.')
  const refresh = 'rTkn12345678'
  const session = JSON.stringify({
    access_token: jwt,
    token_type: 'bearer',
    refresh_token: refresh,
    user: { id: 'u1' },
  })
  const blob = `base64-${Buffer.from(session).toString('base64')}`
  const ref = 'abcdefghijklmnopqrst'
  const sb = `sb-${ref}-auth-token`
  const storage = JSON.stringify(
    {
      cookies: [
        { name: sb, value: blob, domain: 'localhost', path: '/', httpOnly: false },
        { name: 'theme', value: 'dark', domain: 'localhost', path: '/' },
      ],
      origins: [
        {
          origin: 'http://localhost:3000',
          localStorage: [
            { name: sb, value: session },
            { name: 'ui', value: 'compact' },
          ],
        },
      ],
    },
    null,
    2,
  )
  const leaks = [
    jwt.split('.')[1] ?? '',
    refresh,
    blob.slice(7, 40),
    blob.slice(60, 90),
    's%3Aabc123',
    'a1b2c3d4e5',
    'dXNlcjpw',
  ]

  it.each([
    ['a raw cookie header', `Cookie: ${sb}=${blob}; theme=dark`, `Cookie: ${sb}=[redacted]; theme=dark`],
    [
      'a chunked cookie',
      `cookie: ${sb}.0=${blob.slice(0, 60)}; ${sb}.1=${blob.slice(60)}`,
      `${sb}.0=[redacted]; ${sb}.1=[redacted]`,
    ],
    [
      'a set-cookie header',
      'Set-Cookie: sid=s%3Aabc123.sig; Path=/; HttpOnly; SameSite=Lax',
      'sid=[redacted]; Path=/; HttpOnly; SameSite=Lax',
    ],
    [
      'headers as JSON',
      `{"cookie": "${sb}=${blob}", "accept": "*/*"}`,
      `{"cookie": "${sb}=[redacted]", "accept": "*/*"}`,
    ],
    ['headers as a dict', `{'Cookie': 'connect.sid=s%3Aabc123.x'}`, `{'Cookie': 'connect.sid=[redacted]'}`],
    ['basic authorization', 'Authorization: Basic dXNlcjpwYXNzd29yZA==', 'Authorization: Basic [redacted]'],
    ['token authorization in JSON', '"authorization": "Token a1b2c3d4e5f6g7h8"', '"authorization": "Token [redacted]"'],
    [
      'negotiate proxy authorization',
      'Proxy-Authorization: Negotiate a1b2c3d4e5YIIGhg==',
      'Proxy-Authorization: Negotiate [redacted]',
    ],
    ['a schemeless authorization', 'authorization: a1b2c3d4e5f6g7h8i9', 'authorization: [redacted]'],
    ['a JWT after an encoded quote', `%22${jwt}%22`, '%22[redacted]%22'],
    ['a base64 session', `value: ${blob}`, 'value: base64-[redacted]'],
    ['a Supabase key in local storage', `{"${sb}": ${JSON.stringify(session)}}`, `{"${sb}": "[redacted]"}`],
    [
      'an escaped token in a JSON string',
      `{\\"refresh_token\\":\\"${refresh}\\"}`,
      '{\\"refresh_token\\":\\"[redacted]\\"}',
    ],
    [
      'a NextAuth cookie',
      `__Secure-next-auth.session-token=${refresh}; Path=/`,
      '__Secure-next-auth.session-token=[redacted]',
    ],
    ['a host cookie', `__Host-session=${refresh}`, '__Host-session=[redacted]'],
    ['a PHP session', 'PHPSESSID=9a8b7c6d5e4f3a2b1c0d', 'PHPSESSID=[redacted]'],
    ['a Django session', 'sessionid=a1b2c3d4e5f6g7h8', 'sessionid=[redacted]'],
    ['a Rails session', `_shop_session=${refresh}`, '_shop_session=[redacted]'],
    [
      'a redirect fragment',
      `/cb#access_token=${jwt}&refresh_token=${refresh}&expires_in=3600`,
      '&refresh_token=[redacted]&expires_in=3600',
    ],
    [
      'a form body',
      `grant_type=refresh_token&refresh_token=${refresh}`,
      'grant_type=refresh_token&refresh_token=[redacted]',
    ],
    ['an id token in JSON', `{"id_token": "${refresh}abc"}`, '{"id_token": "[redacted]"}'],
    ['storage state', storage, `"value": "[redacted]"`],
    ['inspected cookies', `{\n  name: '${sb}',\n  value: '${blob}',\n  domain: 'localhost'\n}`, `value: '[redacted]'`],
    ['a netrc line', `machine api.example.test login ada password ${refresh}`, 'login ada password [redacted]'],
    ['a netrc block', `machine api.example.test\n  login ada\n  password ${refresh}`, '  password [redacted]'],
    [
      'curl -b',
      `curl -b 'sid=${refresh}; theme=dark' https://x.test`,
      `curl -b 'sid=[redacted]; theme=dark' https://x.test`,
    ],
    ['curl --cookie', `curl --cookie ${sb}=${refresh} https://x.test`, `--cookie ${sb}=[redacted] https://x.test`],
    ['curl -H with a session header', `curl -H 'X-Session-Token: ${refresh}' x`, `-H 'X-Session-Token: [redacted]' x`],
    [
      'document.cookie output',
      `> document.cookie\n'_ga=GA1.1.123.456; ${sb}=${blob}'`,
      `'_ga=GA1.1.123.456; ${sb}=[redacted]'`,
    ],
  ])('redacts %s', (_name, input, expected) => {
    expect(redactCredentials(input)).toContain(expected)
    for (const out of [redactCredentials(input), redactSecrets(input)]) {
      for (const leak of leaks) {
        expect(out).not.toContain(leak)
      }
    }
    expect(credentialFindings(input).length).toBeGreaterThan(0)
  })

  it('keeps the storage state readable and hides only its sessions', () => {
    const out = JSON.parse(redactCredentials(storage)) as typeof storage
    expect(JSON.stringify(out)).toContain('"value":"dark"')
    expect(JSON.stringify(out)).toContain('"value":"compact"')
    expect(JSON.stringify(out)).not.toContain(refresh)
  })

  it('redacts by key in parsed JSON, storage pairs included', () => {
    const value = {
      headers: { Cookie: `${sb}=${blob}`, Authorization: 'Basic dXNlcjpwYXNzd29yZA==', Accept: '*/*' },
      [sb]: session,
      session_id: '3f2c9a1e-8b7d-4c6e-9f0a-1b2c3d4e5f60',
      cookies: [
        { name: sb, value: refresh },
        { name: 'theme', value: 'dark' },
      ],
    }
    expect(scrubValue(value)).toEqual({
      headers: { Cookie: `${sb}=[redacted]`, Authorization: 'Basic [redacted]', Accept: '*/*' },
      [sb]: '[redacted]',
      session_id: '3f2c9a1e-8b7d-4c6e-9f0a-1b2c3d4e5f60',
      cookies: [
        { name: sb, value: '[redacted]' },
        { name: 'theme', value: 'dark' },
      ],
    })
  })

  it.each([
    'git checkout -b feature/cookies',
    'const cookie = req.headers.cookie',
    "res.setHeader('Set-Cookie', `sid=${sid}; HttpOnly`)",
    'session = requests.Session()',
    'headers: { Authorization: `Bearer ${token}` }',
    'Authorization: Bearer <token>',
    '"session_id": "3f2c9a1e-8b7d-4c6e-9f0a-1b2c3d4e5f60"',
    'client.refresh(access_token=access_token, refresh_token=self.refresh_token)',
    'The access_token field holds the token; read the Set-Cookie header.',
    '<SessionProvider session={session}>',
    'sid=abc',
    'Cookie: ${cookieHeader}',
    "{ name: 'commit', value: '9fda298e1c0b7a6d5e4f3a2b1c0d9e8f7a6b5c4d' }",
    'machine learning password manager',
    'curl -H "Content-Type: application/json" -b cookies.txt https://x.test',
    'Bearer authentication tokens expire after an hour.',
    "attempt('cookie write', function () { document.cookie = 'probe=1'; return 'written' })",
    'Cookie: theme=dark; lang=en; consent=yes',
    'Set-Cookie: theme=dark; Path=/; Max-Age=31536000',
  ])('leaves %s alone', (input) => {
    expect(redactCredentials(input)).toBe(input)
    expect(credentialFindings(input)).toEqual([])
  })

  it('is idempotent', () => {
    const once = redactCredentials(storage)
    expect(redactCredentials(once)).toBe(once)
  })
})

describe('the shape rules fixed for output an agent acts on', () => {
  const fake = (...parts: string[]) => parts.join('')
  const npmToken = fake('npm_', 'Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAb7c')
  const tempKey = fake('ASIA', 'QWERTYUIOP', 'ASDFGH')
  const secretKey = fake('wJalrXUtnFEMI', '/K7MDENG/bPxRfiCY', 'EXAMPLEKEY')
  const sessionToken = fake('IQoJb3JpZ2luX2Vj', 'EXAMPLE'.repeat(20))
  const placeholder = fake('seti-secret-', 'openai-', '0123456789abcdef'.repeat(2))

  it('keeps npm variables and redacts real npm tokens', () => {
    const env = ['npm_package_version=1.4.2', 'npm_config_registry=https://registry.npmjs.org/'].join('\n')
    expect(redactCredentials(env)).toBe(env)
    expect(redactCredentials(`//registry.npmjs.org/:_authToken=${npmToken}`)).not.toContain(npmToken)
  })

  it('redacts temporary AWS keys and the JSON that aws configure export-credentials prints', () => {
    const json = JSON.stringify({
      Version: 1,
      AccessKeyId: tempKey,
      SecretAccessKey: secretKey,
      SessionToken: sessionToken,
      Expiration: '2026-12-24T10:00:00+00:00',
    })
    const out = redactCredentials(json)
    expect(out).not.toContain(tempKey)
    expect(out).not.toContain(secretKey)
    expect(out).not.toContain(sessionToken)
    expect(out).toContain('"Expiration":"2026-12-24T10:00:00+00:00"')
    expect(redactSecrets(`aws ${tempKey} s3 ls`)).toBe('aws [redacted] s3 ls')
    const ini = `[default]\naws_secret_access_key = ${secretKey}\naws_session_token = ${sessionToken}`
    expect(redactCredentials(ini)).toBe('[default]\naws_secret_access_key = [redacted]\naws_session_token = [redacted]')
  })

  it('keeps code that names AWS fields', () => {
    const code = [
      'const creds = { secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY, sessionToken: token }',
      'if (body.SessionToken === undefined) throw new Error("no SessionToken")',
    ].join('\n')
    expect(redactCredentials(code)).toBe(code)
  })

  it('keeps an env line that holds a Seti placeholder', () => {
    const line = `OPENAI_API_KEY=${placeholder}`
    expect(redactCredentials(line)).toBe(line)
    expect(credentialFindings(line)).toEqual([])
  })

  it('exempts only a whole placeholder or marker, never a value that starts with one', () => {
    const secret = fake('Pw', '9xQ2vL7mN4kR8sT1')
    expect(redactCredentials('API_KEY="[hidden by Seti: AWS secret key]"')).toBe(
      'API_KEY="[hidden by Seti: AWS secret key]"',
    )
    for (const line of [
      `API_KEY="[hidden by Seti: x] ${secret}"`,
      `API_KEY=seti-secret-${secret}`,
      `API_KEY=${placeholder}${secret}`,
      `curl -H "X-Api-Key: [hidden by Seti: x] ${secret}" https://api.example.com`,
    ]) {
      expect(redactCredentials(line), line).not.toContain(secret)
    }
  })
})
