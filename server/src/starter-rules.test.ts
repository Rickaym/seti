import type {
  CapabilitiesSnapshot,
  McpServer,
  McpTool,
  MessagingService,
  PermissionRule,
  StarterRuleSet,
} from '@seti/shared'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { capabilityCache } from './capabilities.js'
import { tasks } from './db.js'
import { addPermissionRules } from './permission-rules.js'
import { applyStarterRules, declineStarterRules, starterOffers, type OfferSources } from './starter-rules.js'
import { auditEvents } from './store/audit.js'
import { permissionRules } from './store/permissions.js'
import { userApi } from './test-api.js'
import { EA_AUTH } from './test-auth.js'
import { toolServers } from './tool-servers.js'

type Hints = Partial<Pick<McpTool, 'read_only' | 'destructive' | 'open_world'>>

const tool = (name: string, hints: Hints = {}): McpTool => ({
  name,
  description: '',
  read_only: false,
  destructive: false,
  open_world: false,
  ...hints,
})

const server = (name: string, tools: McpTool[]): McpServer => ({
  name,
  status: 'connected',
  scope: 'user',
  source: null,
  transport: null,
  connector_id: null,
  server_version: null,
  error: null,
  tools,
  sign_in: 'none',
})

const snapshot = (servers: McpServer[]): CapabilitiesSnapshot => ({
  cwd: 'starter-probe',
  probed_at: '2026-01-02T00:00:00.000Z',
  duration_ms: 1,
  pending_timed_out: false,
  account: { email: null, organization: null, subscription_type: null, api_provider: null },
  servers,
  skill_groups: [],
  builtin_commands: [],
  subagents: [],
  models: [],
})

const OPEN = { open_world: true }
const READ = { read_only: true, open_world: true }

/** A chat server that annotates its tools, as a plugin's server does. */
const CHAT = server('teamchat', [
  tool('post_message', OPEN),
  tool('read_channel', READ),
  tool('search_people', READ),
  tool('delete_message', { ...OPEN, destructive: true }),
  tool('update_canvas', OPEN),
])

/** A mail server with no annotations, so the words of each name decide. */
const MAIL = server('mailbox', [
  tool('send_email'),
  tool('list_messages'),
  tool('get_message'),
  tool('delete_email'),
  tool('create_label'),
])

/** A WhatsApp bridge, which Seti knows by its own table of sends. */
const BRIDGE = server('whatsapp', [tool('send_message'), tool('send_file'), tool('list_chats'), tool('get_chat')])

const DOCS = server('docs', [tool('search_docs', READ), tool('get_page', READ)])
const TRACKER = server('tracker', [tool('create_issue'), tool('list_issues')])
const SETI = server('seti', [tool('send_message'), tool('list_tasks')])

const ALL = [CHAT, MAIL, BRIDGE, DOCS, TRACKER, SETI]

const identify = async (name: string): Promise<MessagingService | null> =>
  Promise.resolve(name === 'whatsapp' ? 'whatsapp' : null)

const sources = (over: Partial<OfferSources> = {}): OfferSources => ({
  servers: toolServers([snapshot(ALL)]),
  identify,
  rules: [],
  declined: [],
  ...over,
})

const byServer = (sets: readonly StarterRuleSet[]) => new Map(sets.map((set) => [set.server, set]))

describe("starter rules derived from a server's own tools", () => {
  it('reviews sends, asks before deletes, allows reads and leaves other writes alone', async () => {
    const sets = byServer(await starterOffers(sources()))
    expect(sets.get('mcp__teamchat')).toEqual({
      server: 'mcp__teamchat',
      label: 'Teamchat',
      recognised_as: null,
      allow: ['mcp__teamchat__read_channel', 'mcp__teamchat__search_people'],
      review: ['mcp__teamchat__post_message'],
      ask: ['mcp__teamchat__delete_message'],
      left: 1,
    })
  })

  it('reads the names of a server that annotates nothing', async () => {
    const mail = byServer(await starterOffers(sources())).get('mcp__mailbox')
    expect(mail?.review).toEqual(['mcp__mailbox__send_email'])
    expect(mail?.ask).toEqual(['mcp__mailbox__delete_email'])
    expect(mail?.allow).toEqual(['mcp__mailbox__list_messages', 'mcp__mailbox__get_message'])
    expect(mail?.left).toBe(1)
  })

  it("takes a recognised service's sends from its own table", async () => {
    const bridge = byServer(await starterOffers(sources())).get('mcp__whatsapp')
    expect(bridge?.recognised_as).toBe('whatsapp')
    expect(bridge?.review).toEqual(['mcp__whatsapp__send_message', 'mcp__whatsapp__send_file'])
    expect(bridge?.allow).toEqual(['mcp__whatsapp__list_chats', 'mcp__whatsapp__get_chat'])
  })

  it("offers nothing for a server that sends nothing, or for Seti's own", async () => {
    const sets = byServer(await starterOffers(sources()))
    expect([...sets.keys()]).toEqual(['mcp__mailbox', 'mcp__teamchat', 'mcp__whatsapp'])
  })

  it('offers nothing for a server any rule names, or one the user declined', async () => {
    const sets = await starterOffers(
      sources({
        rules: ['mcp__teamchat__read_channel', 'Bash(git status:*)', 'mcp__whatsapp'],
        declined: ['mcp__mailbox'],
      }),
    )
    expect(sets).toEqual([])
  })

  it('tells a server from another whose name starts the same', async () => {
    const sets = byServer(await starterOffers(sources({ rules: ['mcp__teamchat_two__post'] })))
    expect(sets.has('mcp__teamchat')).toBe(true)
  })
})

describe('applying and declining a starter set', () => {
  const app = createApp()
  const { sendRaw } = userApi(app)
  const TASK = 'starter-rules-task'

  const offers = async () =>
    ((await (await sendRaw('GET', '/permissions/starter-rules')).json()) as { data: StarterRuleSet[] }).data

  const mailOffer = async () => {
    const found = (await offers()).find((set) => set.server === 'mcp__mailbox')
    if (found === undefined) {
      throw new Error('no offer for the mail server')
    }
    return found
  }

  const body = ({ server: name, allow, review, ask }: StarterRuleSet) => ({ server: name, allow, review, ask })

  const clearRules = async () => {
    for (const rule of await permissionRules.list(null)) {
      await permissionRules.remove(null, rule.id)
    }
  }

  beforeAll(async () => {
    await tasks.insert({ id: TASK, title: 'Starter', repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await clearRules()
  })

  afterAll(async () => {
    await tasks.remove(TASK)
  })

  const probed = (servers: McpServer[]) => vi.spyOn(capabilityCache, 'all').mockReturnValue([snapshot(servers)])

  it('applies the set the user read as global rules, audited, and offers it no more', async () => {
    probed([MAIL])
    const offer = await mailOffer()
    const res = await sendRaw('POST', '/permissions/starter-rules', body(offer))
    expect(res.status).toBe(200)
    const rules = (await permissionRules.list(null)).map((rule) => `${rule.behavior} ${rule.rule}`)
    expect(rules).toEqual([
      'allow mcp__mailbox__list_messages',
      'allow mcp__mailbox__get_message',
      'review mcp__mailbox__send_email',
      'ask mcp__mailbox__delete_email',
    ])
    expect(await offers()).toEqual([])
    await auditEvents.settled()
    const page = await auditEvents.page({ kind: 'system.starter_rules_applied', limit: 5 })
    expect(page.events[0]?.summary).toBe('Applied the starter rules for Mailbox: 2 allow, 1 review, 1 ask')
  })

  it('refuses a set that is no longer the one on offer', async () => {
    probed([MAIL])
    const offer = await mailOffer()
    const res = await sendRaw('POST', '/permissions/starter-rules', {
      ...body(offer),
      allow: ['mcp__mailbox__list_messages'],
    })
    expect(res.status).toBe(409)
    expect(await permissionRules.list(null)).toEqual([])
  })

  it("offers no set for a server one agent's own rule names", async () => {
    probed([MAIL])
    const task = await tasks.get(TASK)
    if (task === undefined) {
      throw new Error('no task')
    }
    await addPermissionRules(task, { behavior: 'allow', rules: ['mcp__mailbox__get_message'] })
    try {
      expect(await offers()).toEqual([])
      const offer = { server: 'mcp__mailbox', allow: [], review: [], ask: [] }
      expect((await sendRaw('POST', '/permissions/starter-rules', offer)).status).toBe(404)
    } finally {
      for (const rule of await permissionRules.list(TASK)) {
        await permissionRules.remove(TASK, rule.id)
      }
    }
  })

  it('refuses the EA and agents, applying and declining alike', async () => {
    probed([MAIL])
    const offer = await mailOffer()
    expect((await sendRaw('GET', '/permissions/starter-rules', undefined, EA_AUTH)).status).toBe(200)
    expect((await sendRaw('POST', '/permissions/starter-rules', body(offer), EA_AUTH)).status).toBe(403)
    const decline = { server: offer.server }
    expect((await sendRaw('POST', '/permissions/starter-rules/decline', decline, EA_AUTH)).status).toBe(403)
    const agent = { id: TASK, title: 'Starter', seti_control: 'full' as const }
    await expect(asAgent(agent, async () => applyStarterRules(body(offer)))).rejects.toThrow(/Agents cannot/)
    await expect(asAgent(agent, async () => declineStarterRules(offer.server))).rejects.toThrow(/Agents cannot/)
    const applied: PermissionRule[] = await permissionRules.list(null)
    expect(applied).toEqual([])
    expect(await offers()).toHaveLength(1)
  })

  it('declines a set so Seti offers it no more, and audits it once', async () => {
    probed([CHAT])
    expect((await offers()).map((set) => set.server)).toEqual(['mcp__teamchat'])
    expect((await sendRaw('POST', '/permissions/starter-rules/decline', { server: 'mcp__teamchat' })).status).toBe(200)
    expect((await sendRaw('POST', '/permissions/starter-rules/decline', { server: 'mcp__teamchat' })).status).toBe(200)
    expect(await offers()).toEqual([])
    expect(await permissionRules.list(null)).toEqual([])
    await auditEvents.settled()
    const page = await auditEvents.page({ kind: 'system.starter_rules_declined', limit: 5 })
    expect(page.events.filter((event) => event.detail.server === 'mcp__teamchat')).toHaveLength(1)
  })
})
