import { afterEach, describe, expect, it, vi } from 'vitest'
import type { McpLogin } from '../mcp-oauth.js'
import { openHostGmail } from '../threads/gmail-client.js'
import { threadMessages } from '../threads/gmail-thread.js'
import { callNativeGmail, nativeGmailTools } from './native.js'
import {
  ANSWERED_HEADERS,
  FAKE_TOKEN,
  MESSAGE_ID,
  THREAD_ID,
  fakeGoogle,
  fullMessage,
  googleError,
} from './test-google.js'

const login: McpLogin = {
  key: 'mail|1',
  name: 'mail',
  url: new URL('https://gmailmcp.googleapis.com/mcp/v1'),
  accessToken: FAKE_TOKEN,
  refreshToken: undefined,
  expiresAt: undefined,
  clientId: undefined,
  clientSecret: undefined,
  authorizationServer: undefined,
  metadataUrl: undefined,
}
const state = vi.hoisted(() => ({ changed: false, native: true, valid: true }))
vi.mock('../integration-registry.js', () => ({
  runtimePins: async () => Promise.resolve(state.native ? [{ name: 'mail', provider: 'gmail', revision: 'pin' }] : []),
  integrationRegistry: async () =>
    Promise.resolve({ drivers: [{ name: 'mail', provider: 'gmail', revision: 'pin', native: state.valid }] }),
}))
vi.mock('../sandbox-mcp.js', async (original) => ({
  ...(await original<object>()),
  mcpTokens: {
    logins: () => [state.changed ? { ...login, key: 'mail|2' } : login],
    tokenFor: async () => Promise.resolve(FAKE_TOKEN),
  },
}))
const message = fullMessage({
  mimeType: 'multipart/mixed',
  headers: ANSWERED_HEADERS,
  parts: [
    { mimeType: 'text/plain', content: 'Hello!\n> earlier reply' },
    { mimeType: 'application/pdf', filename: 'plan.pdf', attachmentId: 'remote-id' },
  ],
})
const run = async (name: string, args: Record<string, unknown>) => callNativeGmail(name, args, 'mail', 'task')

afterEach(() => {
  vi.unstubAllGlobals()
  state.changed = false
  state.valid = true
  state.native = true
})

describe('native Gmail', () => {
  it('searches with encoded Gmail syntax and an opaque next page without opening messages', async () => {
    const google = fakeGoogle(() =>
      Response.json({ threads: [{ id: THREAD_ID, snippet: 'hello' }], nextPageToken: 'next' }),
    )
    vi.stubGlobal('fetch', google.fetcher)
    const query = 'from:ada@example.org & label:trip'
    const result = await run('search_threads', { query, pageToken: 'a+b', labelIds: ['A', 'B'] })
    expect(result.content[0]?.type).toBe('text')
    expect(JSON.stringify(result.content)).toContain(THREAD_ID)
    expect(google.seen).toHaveLength(1)
    const url = new URL(google.seen[0]?.url ?? '')
    expect(url.origin + url.pathname).toBe('https://gmail.googleapis.com/gmail/v1/users/me/threads')
    expect(url.searchParams.get('q')).toBe(query)
    expect(url.searchParams.get('pageToken')).toBe('a+b')
    expect(url.searchParams.getAll('labelIds')).toEqual(['A', 'B'])
    expect(google.seen[0]?.headers.get('authorization')).toBe(`Bearer ${FAKE_TOKEN}`)
  })

  it('keeps recipient and attachment metadata while withholding attachment IDs and contents', async () => {
    const google = fakeGoogle(() => Response.json(message))
    vi.stubGlobal('fetch', google.fetcher)
    const result = await run('get_message', { messageId: MESSAGE_ID })
    expect(result.isError).toBeUndefined()
    const text = JSON.stringify(result)
    expect(text).toContain('plan.pdf')
    expect(text).toContain('Hello!')
    expect(text).toContain('owner@example.com')
    expect(text).not.toContain('remote-id')
    expect(google.seen).toHaveLength(1)
  })

  it('reads the same plain text thread for agents and follows, decoding HTML and sent labels', async () => {
    const sent = fullMessage(
      { mimeType: 'text/html', content: '<p>Sent here</p><script>hidden</script>', headers: ANSWERED_HEADERS },
      { labelIds: ['SENT'], id: 'abc123ef' },
    )
    const google = fakeGoogle(() => Response.json({ id: THREAD_ID, messages: [message, sent] }))
    vi.stubGlobal('fetch', google.fetcher)
    expect((await run('get_thread', { threadId: THREAD_ID })).isError).toBeUndefined()
    const session = await openHostGmail()
    const messages = threadMessages(await session?.thread(THREAD_ID))
    expect(messages[0]).toMatchObject({
      id: MESSAGE_ID,
      from: 'ada@example.org',
      from_name: 'Ada Example',
      text: 'Hello!',
    })
    expect(messages[1]).toMatchObject({ labels: ['SENT'], text: 'Sent here' })
    expect(google.seen.map((call) => call.method)).toEqual(['GET', 'GET'])
  })

  it('keeps unpinned accounts on the connector and refuses a stale native pin', async () => {
    const google = fakeGoogle(() =>
      Response.json({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '{"messages":[]}' }] } }),
    )
    vi.stubGlobal('fetch', google.fetcher)
    state.valid = false
    await expect(openHostGmail()).rejects.toThrow('connection changed')
    expect(google.seen).toHaveLength(0)
    state.native = false
    const session = await openHostGmail()
    await session?.thread(THREAD_ID)
    expect(google.seen[0]?.url).toBe(login.url.href)
  })

  it('refuses another server, malformed IDs and unknown tools before making any request', async () => {
    const google = fakeGoogle(() => Response.json(message))
    vi.stubGlobal('fetch', google.fetcher)
    expect((await run('get_message', { messageId: '../me' })).isError).toBe(true)
    expect((await run('get_thread', { threadId: THREAD_ID, server: 'private' })).isError).toBe(true)
    expect((await run('send_message', {})).isError).toBe(true)
    expect((await callNativeGmail('list_labels', {}, 'private', 'task')).isError).toBe(true)
    expect(google.seen).toEqual([])
  })

  it('fails closed without a matching approval and never asks the connector to send', async () => {
    const google = fakeGoogle(() => Response.json(message))
    vi.stubGlobal('fetch', google.fetcher)
    const answer = await run('reply', { messageId: MESSAGE_ID, body: 'Thanks!' })
    expect(answer.isError).toBe(true)
    expect(JSON.stringify(answer.content)).toContain('needs approval')
    expect(
      nativeGmailTools.filter((entry) => entry.annotations?.readOnlyHint !== true).map((entry) => entry.name),
    ).toEqual(['reply'])
    expect(google.seen).toEqual([])
  })

  it('does not disclose results after the account changes or the API refuses access', async () => {
    const google = fakeGoogle(() => {
      state.changed = true
      return Response.json(message)
    })
    vi.stubGlobal('fetch', google.fetcher)
    const changed = await run('get_message', { messageId: MESSAGE_ID })
    expect(changed.isError).toBe(true)
    expect(JSON.stringify(changed)).not.toContain('plan.pdf')
    const refused = fakeGoogle(() => googleError(403, 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'))
    vi.stubGlobal('fetch', refused.fetcher)
    expect((await run('list_labels', {})).isError).toBe(true)
    expect(refused.seen).toHaveLength(1)
  })
})
