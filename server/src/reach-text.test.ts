import { reachWhy, type AgentReach, type ReachItem } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { reachForAgent, reachLine, reachOffItems } from './reach-text.js'

const item = (fields: Partial<ReachItem> & Pick<ReachItem, 'key' | 'name'>): ReachItem => ({
  group: 'keys',
  detail: null,
  state: 'off',
  source: 'default',
  why: reachWhy('default_off'),
  lever: { kind: 'switch', key: fields.key },
  agent_ask: null,
  ea_may: false,
  used: null,
  ...fields,
})

const reach = (items: ReachItem[], isolation: AgentReach['isolation'] = 'closed'): AgentReach => ({
  task_id: 'task-1',
  isolation,
  days: 7,
  counting_since: '2026-12-12',
  items,
  reached: [],
  sockets: [],
  moving: null,
})

const REFUSED = item({
  key: 'host:api.vendor.test:443',
  group: 'network',
  name: 'api.vendor.test',
  why: reachWhy('not_allowed', '3 times'),
  lever: { kind: 'allow_host', host: 'api.vendor.test', port: 443 },
  agent_ask: 'allow_host',
})
const OTHER = item({
  key: 'net:other',
  group: 'network',
  name: 'Other protocols',
  source: 'fixed',
  why: reachWhy('not_http'),
  lever: { kind: 'switch', key: 'sandbox' },
})
const SERVICES = item({
  key: 'net:machine',
  group: 'network',
  name: "This machine's services",
  why: reachWhy('host_service'),
  lever: { kind: 'switch', key: 'docker' },
  agent_ask: 'command',
})
const GITHUB = item({
  key: 'github',
  name: 'GitHub',
  why: reachWhy('no_token'),
  lever: { kind: 'page', page: 'credentials' },
})
const EXPIRED = item({
  key: 'mcp:linear',
  group: 'tools',
  name: 'linear',
  state: 'limited',
  why: reachWhy('sign_in_expired'),
  lever: { kind: 'sign_in', server: 'linear' },
})

describe('the prompt lines from reach', () => {
  it('tells the agent the reason and its own request where it may ask', () => {
    expect(reachLine(REFUSED, 'closed', 'self')).toBe(
      'api.vendor.test: Refused 3 times: not on its allowlist. Ask with request_change, kind allow_host.',
    )
    expect(reachLine(SERVICES, 'closed', 'self')).toBe(
      "This machine's services: Services on this machine are outside the sandbox. " +
        'Ask with request_change, kind command: /seti:access docker on.',
    )
  })

  it('names what the user does when the agent cannot ask, at Seti control Off too', () => {
    expect(reachLine(GITHUB, 'closed', 'self')).toBe(
      'GitHub: Its credential has no GitHub token. If you need it, say why in your message; the user ' +
        'changes it in Settings, Credentials.',
    )
    expect(reachLine(REFUSED, 'closed', 'off')).toBe(
      'api.vendor.test: Refused 3 times: not on its allowlist. If you need it, say why in your message; ' +
        'the user changes it with Allow host.',
    )
    expect(reachLine(EXPIRED, 'closed', 'self')).toContain('the user changes it by signing in to linear.')
  })

  it('never advises a sandboxed agent to leave the sandbox', () => {
    expect(reachLine(OTHER, 'closed', 'self')).toBe('Other protocols: Only HTTP and HTTPS leave the sandbox.')
    const connection = item({ key: 'connection:1', name: 'Stripe', lever: { kind: 'switch', key: 'sandbox' } })
    expect(reachLine(connection, 'none', 'self')).toContain('the user changes it in your access.')
  })

  it('lists what is not working first, leaves off MCP servers to their own list, and caps at eight', () => {
    const offServer = item({ key: 'mcp:posthog', group: 'tools', name: 'posthog' })
    const pack = item({ key: 'pack:p1', group: 'tools', name: 'Runbook' })
    const on = item({ key: 'ssh:db', name: 'db', state: 'on', why: null })
    const host = item({ key: 'aws', name: 'AWS', state: 'host' })
    const noKey = item({ key: 'ssh:k8s', name: 'k8s', state: 'limited', why: reachWhy('missing_key', 'k8s') })
    const { shown, more } = reachOffItems(reach([pack, OTHER, offServer, on, host, noKey, GITHUB]))
    expect(shown.map((entry) => entry.name)).toEqual(['k8s', 'Other protocols', 'GitHub', 'Runbook'])
    expect(more).toBe(0)

    const many = Array.from({ length: 11 }, (_, i) => item({ key: `ssh:h${String(i)}`, name: `h${String(i)}` }))
    const capped = reachOffItems(reach(many))
    expect(capped.shown).toHaveLength(8)
    expect(capped.more).toBe(3)
  })

  it('leaves out what moves with sessions and refusals, so the prompt does not restart sessions', () => {
    expect(reachOffItems(reach([REFUSED, EXPIRED, GITHUB])).shown.map((entry) => entry.name)).toEqual(['GitHub'])
  })

  it('counts a name it will not spell out', () => {
    const odd = item({ key: 'connection:2', name: 'https://x.test/?token=abc' })
    const { shown, more } = reachOffItems(reach([odd, GITHUB]))
    expect(shown.map((entry) => entry.name)).toEqual(['GitHub'])
    expect(more).toBe(1)
  })
})

describe("the agents' agent_access rendering", () => {
  it('groups the items with Seti words, who changes them and how the agent asks', () => {
    const used = { requests: 12, writes: null, last_day: '2026-12-11' }
    const on = item({ key: 'mcp:seti', group: 'tools', name: 'seti', state: 'on', why: null, used })
    const view = reachForAgent(reach([REFUSED, OTHER, GITHUB, on]), 'self')
    expect(view.groups.map((entry) => entry.group)).toEqual(['network', 'keys', 'tools'])
    expect(view.groups[0]?.items).toEqual([
      {
        name: 'api.vendor.test',
        state: 'off',
        source: 'default',
        why: 'Refused 3 times: not on its allowlist',
        lever: 'the user, with Allow host',
        ask: 'request_change, kind allow_host',
      },
      { name: 'Other protocols', state: 'off', source: 'fixed', why: 'Only HTTP and HTTPS leave the sandbox' },
    ])
    expect(view.groups[1]?.items).toEqual([
      {
        name: 'GitHub',
        state: 'off',
        source: 'default',
        why: 'Its credential has no GitHub token',
        lever: 'the user, in Settings, Credentials',
      },
    ])
    expect(view.groups[2]?.items).toEqual([{ name: 'seti', state: 'on', source: 'default', used }])
  })

  it('offers no request at Seti control Off', () => {
    const view = reachForAgent(reach([REFUSED]), 'off')
    expect(view.groups[0]?.items[0]).not.toHaveProperty('ask')
  })
})
