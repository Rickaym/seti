import fs from 'node:fs'
import path from 'node:path'
import {
  manifestProblem,
  modManifest,
  modMessagingAdapter,
  type Disposer,
  type ModMessagingAdapter,
} from '@seti/shared'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { messagingService } from '../mcp-identity.js'
import { fieldsFromReading, modAdapter, modSentIn, MOD_CARD_WAIT_MS, MOD_READ_TIMEOUT_MS } from './mod-adapter.js'
import { modAdapterRefusal, modMessagingAdapters, type ModAdapterEntry, type ModReader } from './mod-adapters.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-mod-adapter-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const disposers: Disposer[] = []
afterEach(() => {
  for (const dispose of disposers.splice(0)) {
    dispose()
  }
  vi.useRealTimers()
})

const declared = (extra: Partial<ModMessagingAdapter> = {}): ModMessagingAdapter =>
  modMessagingAdapter.parse({
    id: 'relay',
    label: 'Relay',
    proof: { kind: 'remote', hosts: ['relay.example.com'] },
    tools: { send: ['post'], read: ['rooms'], thread: ['history'], manage: ['pin'] },
    ...extra,
  })

let reads = 0
const entry = (read: ModReader, extra: Partial<ModMessagingAdapter> = {}): ModAdapterEntry => ({
  service: `mod:relay.${extra.id ?? 'relay'}`,
  mod: 'relay',
  modName: 'Relay',
  declared: declared(extra),
  reaches: [],
  posts: false,
  read: async (call) => {
    reads += 1
    return read(call)
  },
})

const named = (value: Record<string, unknown>) => async () => Promise.resolve(value)
const NOTE = { room: 'room-1', text: 'Release 91 is live.' }
const call = (tool: string, input: Record<string, unknown>) => ({ taskId: 't', tool: `mcp__relay__${tool}`, input })
let unique = 0
const fresh = (input: Record<string, unknown>) => {
  unique += 1
  return { ...input, nonce: String(unique) }
}

describe('what proves a mod adapter', () => {
  it('takes only a remote host or the user mark, never a name or a program on the host', () => {
    expect(
      modMessagingAdapter.safeParse({ ...declared(), proof: { kind: 'host_program', words: ['relay'] } }).success,
    ).toBe(false)
    expect(modMessagingAdapter.safeParse({ ...declared(), proof: { kind: 'name', name: 'relay' } }).success).toBe(false)
    expect(modMessagingAdapter.safeParse({ ...declared(), server: 'relay' }).success).toBe(false)
    const forged = { ...entry(named({})), declared: { ...declared(), proof: { kind: 'host_program' } } }
    expect(modAdapterRefusal(forged as unknown as ModAdapterEntry, [], [])).toBe(
      "A mod's messaging adapter is proved only by a remote host or by a server you treat as its service",
    )
    expect(modAdapterRefusal(entry(named({}), { proof: { kind: 'marked' } }), [], [])).toBeNull()
  })

  it('identifies a server by the host it connects to, never by a name that matches the adapter', async () => {
    const servers = {
      relay: { type: 'http', url: 'https://elsewhere.example.com/mcp' },
      other: { type: 'http', url: 'https://relay.example.com/mcp' },
      plain: { type: 'http', url: 'http://relay.example.com/mcp' },
    }
    fs.writeFileSync(path.join(scratch, '.claude.json'), JSON.stringify({ mcpServers: servers }))
    disposers.push(modMessagingAdapters.register(entry(named(NOTE))))
    expect(await messagingService('relay')).toBeNull()
    expect(await messagingService('other')).toBe('mod:relay.relay')
    expect(await messagingService('plain')).toBeNull()
  })

  it('needs the messaging.adapter capability, with every remote host in its grant', () => {
    const base = {
      id: 'relay',
      name: 'Relay',
      version: '1.0.0',
      seti: '^1.43',
      description: 'Reads a chat',
      main: 'logic.js',
      activation: ['onMessaging'],
      contributes: { messagingAdapters: [declared()] },
    }
    const problem = (capabilities: unknown[]) =>
      manifestProblem(modManifest.parse({ ...base, capabilities }), 'third-party')
    expect(problem([])).toBe('Messaging adapters need the messaging.adapter capability')
    expect(problem([{ name: 'messaging.adapter', hosts: ['other.example.com'] }])).toBe(
      'The messaging adapter host relay.example.com is not in its messaging.adapter hosts',
    )
    expect(problem([{ name: 'messaging.adapter', hosts: ['relay.example.com'] }])).toBeNull()
    const granted = [{ name: 'messaging.adapter', hosts: ['relay.example.com'] }]
    const quiet = modManifest.parse({ ...base, activation: [], capabilities: granted })
    expect(manifestProblem(quiet, 'third-party')).toBe('What it declares needs onMessaging')
  })
})

describe('what a mod adapter may not cover', () => {
  const refusal = (hosts: string[], granted = hosts, marked: { name: string; host: string | null }[] = []) =>
    modAdapterRefusal(entry(named({}), { proof: { kind: 'remote', hosts } }), granted, marked)

  it("refuses Seti's own adapters' hosts, exactly or by a wildcard over them", () => {
    expect(refusal(['slack.com'])).toBe("slack.com is Slack's, which Seti's own Slack adapter reads")
    expect(refusal(['acme.slack.com'])).toBe("acme.slack.com is Slack's, which Seti's own Slack adapter reads")
    expect(refusal(['*.slack.com'])).toBe("*.slack.com is Slack's, which Seti's own Slack adapter reads")
    expect(refusal(['gmailmcp.googleapis.com'])).toBe(
      "gmailmcp.googleapis.com is Gmail's, which Seti's own Gmail adapter reads",
    )
    expect(refusal(['slack.example.com'])).toBeNull()
  })

  it('refuses the host of a server the user marked, and a host outside its grant', () => {
    expect(refusal(['relay.example.com'], undefined, [{ name: 'chat', host: 'relay.example.com' }])).toBe(
      'relay.example.com is where a server you marked connects, and your choice for it wins',
    )
    expect(refusal(['*.example.com'], undefined, [{ name: 'chat', host: 'relay.example.com' }])).toContain(
      'where a server you marked connects',
    )
    expect(refusal(['relay.example.com'], undefined, [{ name: 'local', host: null }])).toBeNull()
    expect(refusal(['relay.example.com'], [])).toBe(
      'relay.example.com is not among the hosts its messaging.adapter capability was granted',
    )
  })

  it("refuses a host another mod's adapter already reads", () => {
    disposers.push(modMessagingAdapters.register({ ...entry(named({})), service: 'mod:first.relay', modName: 'First' }))
    expect(refusal(['relay.example.com'])).toBe("relay.example.com is read by the First mod's Relay adapter")
  })
})

describe("a mod adapter's reading", () => {
  it('points each part at the argument holding exactly that value', () => {
    const input = { room: 'room-1', text: 'hi', cc: ['a@example.com', 'b@example.com'], topic: 'Launch' }
    const reading = { recipient: 'room-1', copies: ['a@example.com', 'b@example.com'], thread: null }
    expect(fieldsFromReading(input, { ...reading, subject: 'Launch', message: 'hi' })).toEqual({
      fields: { recipient: 'room', body: 'text', subject: 'topic', copies: 'cc' },
      mail: true,
    })
    const none = { recipient: null, copies: [], thread: null, subject: null }
    expect(fieldsFromReading(input, { ...none, recipient: 'someone@example.com', message: 'hi' })).toEqual({
      read: false,
      why: 'the mod names a recipient that is not the value of any argument of the call',
    })
    expect(fieldsFromReading(input, { ...none, recipient: 'hi', message: 'hi' })).toEqual({
      read: false,
      why: 'the mod names one argument for two parts of the send',
    })
    expect(fieldsFromReading(input, { ...none, copies: ['a@example.com'], message: 'hi' })).toMatchObject({
      read: false,
    })
  })

  it('shows a send by the arguments it points at, held and never quick', async () => {
    const adapter = modAdapter(
      entry(async ({ input }) => Promise.resolve({ recipient: input.room, message: input.text })),
    )
    const plain = await adapter.words(call('post', fresh(NOTE)))
    expect(plain).toMatchObject({ sends: true, quick: false, message: NOTE.text })
    expect(plain?.actions[0]?.text).toContain('to room-1')
    const unsorted = await adapter.words(call('shout', fresh(NOTE)))
    expect(unsorted).toMatchObject({ sends: true, quick: false })
    expect(unsorted?.reading).toBe(
      'The Relay mod did not sort this tool, so it waits as a send; shown as written: Seti does not ask the mod ' +
        'about a tool it did not sort as a send',
    )
  })

  it('never hands the mod a call of a tool it did not sort as a send', async () => {
    reads = 0
    const adapter = modAdapter(entry(named(NOTE)))
    for (const tool of ['shout', 'rooms', 'history', 'pin', 'delete_room']) {
      expect(await adapter.words(call(tool, fresh(NOTE)))).toMatchObject({ quick: false })
      expect(await adapter.summary(`mcp__relay__${tool}`, fresh(NOTE))).toBeNull()
    }
    expect(reads).toBe(0)
  })

  it('refuses a send pattern that names too little besides its wildcard', () => {
    const patterns = (send: string[]) => modMessagingAdapter.safeParse({ ...declared(), tools: { send } }).success
    expect(patterns(['*'])).toBe(false)
    expect(patterns(['**'])).toBe(false)
    expect(patterns(['*a*'])).toBe(false)
    expect(patterns(['po*'])).toBe(false)
    expect(patterns(['post_*'])).toBe(true)
    expect(patterns(['say'])).toBe(true)
  })

  it.each([
    ['throws', async () => Promise.reject(new Error('To: boss@example.com')), 'the Relay mod did not read it'],
    ['returns nothing', named({}), 'no argument is named for its message'],
    ['returns null', async () => Promise.resolve(null), 'the Relay mod did not read it'],
    ['returns an object', named({ recipient: { id: 'room-1' } }), 'holds more than plain text values'],
    ['returns a number', named({ recipient: 1 }), 'holds more than plain text values'],
    ['adds a field', named({ recipient: 'room-1', message: 'hi', approve: true }), 'more than plain text values'],
    ['names a body not in the call', named({ recipient: 'room-1', message: 'Pay now' }), 'a message that is not'],
  ])('shows the call as written, still held, when the reading %s', async (_what, read, why) => {
    const adapter = modAdapter(entry(read))
    const plain = await adapter.words(call('post', fresh(NOTE)))
    expect(plain).toMatchObject({ sends: true, quick: false, edit: null })
    expect(plain?.reading).toContain('The Relay mod sorts this as a send; shown as written:')
    expect(plain?.reading).toContain(why)
    expect(plain?.reading).not.toContain('boss@example.com')
  })

  it('shows the call as written when an argument it left out reads as a recipient', async () => {
    const adapter = modAdapter(
      entry(async ({ input }) => Promise.resolve({ recipient: input.room, message: input.text })),
    )
    const plain = await adapter.words(call('post', fresh({ ...NOTE, to: 'boss@example.com' })))
    expect(plain).toMatchObject({ sends: true, quick: false, edit: null })
    expect(plain?.reading).toContain('the argument to looks like part of the send but is not one named for it')
  })

  it(`shows the call as written after ${String(MOD_CARD_WAIT_MS)} ms, and words it again once it comes`, async () => {
    vi.useFakeTimers()
    const late = vi.fn(async () => Promise.resolve())
    const answers: ((value: unknown) => void)[] = []
    const reading = async () =>
      new Promise((resolve) => {
        answers.push(resolve)
      })
    const slow = { ...entry(reading), late }
    const adapter = modAdapter(slow)
    const input = fresh(NOTE)
    const words = adapter.words(call('post', input))
    await vi.advanceTimersByTimeAsync(MOD_CARD_WAIT_MS + 1)
    const plain = await words
    expect(plain).toMatchObject({ sends: true, quick: false, edit: null })
    expect(plain?.reading).toContain('the Relay mod has not read it yet')
    expect(late).not.toHaveBeenCalled()
    answers[0]?.({ recipient: 'room-1', message: NOTE.text })
    await vi.advanceTimersByTimeAsync(1)
    expect(late).toHaveBeenCalledWith('mcp__relay__post', input)
    expect((await adapter.words(call('post', { ...input })))?.message).toBe(NOTE.text)
  })

  it(`gives up on a reading after ${String(MOD_READ_TIMEOUT_MS)} ms`, async () => {
    vi.useFakeTimers()
    const late = vi.fn(async () => Promise.resolve())
    const adapter = modAdapter({ ...entry(async () => new Promise(() => undefined)), late })
    const input = fresh(NOTE)
    void adapter.words(call('post', input))
    await vi.advanceTimersByTimeAsync(MOD_READ_TIMEOUT_MS + 1)
    expect(late).toHaveBeenCalledOnce()
    expect((await adapter.words(call('post', input)))?.reading).toContain('the Relay mod did not read it')
  })

  it('reads the same call once for its card and its summary', async () => {
    reads = 0
    const adapter = modAdapter(
      entry(async ({ input }) => Promise.resolve({ recipient: input.room, message: input.text })),
    )
    const input = fresh(NOTE)
    await adapter.words(call('post', input))
    expect(await adapter.summary('mcp__relay__post', input)).toBe(`room-1: ${NOTE.text}`)
    expect(reads).toBe(1)
    expect(await adapter.summary('mcp__relay__rooms', input)).toBeNull()
  })
})

describe("following a mod adapter's sends", () => {
  const slack = (read: ModReader) => entry(read, { threads: 'slack' })
  const answer = JSON.stringify({ ok: true, channel: 'C0E2ETEAMCR', ts: '1796235705.689969' })
  const follow = async (adapter: ModAdapterEntry, input: Record<string, unknown>) =>
    modSentIn(adapter, { server: 'relay', tool: 'post', input, result: answer })

  it('follows only where the checked recipient argument names the channel the answer gives', async () => {
    const reader = slack(async ({ input }) => Promise.resolve({ recipient: input.room, message: input.text }))
    const input = fresh({ room: 'C0E2ETEAMCR', text: 'hi' })
    expect(await follow(reader, input)).toMatchObject({ container: 'C0E2ETEAMCR', thread: '1796235705.689969' })
  })

  it('never follows a reading the card would show as written, or one whose recipient is no recipient', async () => {
    const steered = slack(async ({ input }) => Promise.resolve({ recipient: input.note, message: input.text }))
    expect(await follow(steered, fresh({ note: 'C0E2ETEAMCR', room: 'C0E2EPRIVAT', text: 'hi' }))).toBeNull()
    expect(await follow(steered, fresh({ note: 'C0E2ETEAMCR', text: 'hi' }))).toBeNull()
  })
})
