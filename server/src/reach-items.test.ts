import {
  MACHINE_REFUSAL,
  REACH_REASONS,
  type AccessItem,
  type DockerAccess,
  type McpSessionState,
  type ReachItem,
  type ReachReason,
  type Task,
  type TaskAccessView,
} from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { tasks } from './db.js'
import type { ReachFacts } from './reach-facts.js'
import { reachItems } from './reach-groups.js'

const ID = 'reach-fixture'
await tasks.insert({ id: ID, title: 'Fixture', repo_id: null, cwd: '/work/app', worktree: false, pr_urls: [] })
const stored = await tasks.get(ID)
if (stored === undefined) {
  throw new Error('the task was not stored')
}
const TASK: Task = { ...stored, sandbox: true, docker: false, seti_control: 'self', workers: false }

/** Text an agent could have written; no reason may carry it. */
const PLANTED = 'planted-agent-text'

const accessItem = (kind: AccessItem['kind'], id: string, fields: Partial<AccessItem> = {}): AccessItem => ({
  kind,
  id,
  name: id,
  detail: null,
  default_enabled: false,
  credential: null,
  override: null,
  enabled: true,
  jump_for: [],
  missing_key: [],
  session: null,
  unusable: null,
  ...fields,
})

const session = (fields: Partial<McpSessionState>): McpSessionState => ({
  status: 'connected',
  reason: PLANTED,
  sign_in: 'none',
  at: '2026-12-12T00:00:00.000Z',
  ...fields,
})

const ACCESS: TaskAccessView = {
  task_id: ID,
  sandboxed: true,
  items: [],
  profile: { id: 'ops', name: 'Ops' },
  seti_control: 'self',
  workers: false,
  hosts: [],
  docker: { on: false, unavailable: null, holders: [], stopped: null },
  aws: { state: 'off', role: 'arn:aws:iam::123456789012:role/ops', region: 'eu-central-1' },
  github: { state: 'set', default: true, owners: [] },
}

interface Fixture {
  task?: Partial<Task>
  access?: Partial<TaskAccessView>
  facts?: Partial<ReachFacts>
}

function factsOf({ task = {}, access = {}, facts = {} }: Fixture = {}): ReachFacts {
  return {
    task: { ...TASK, ...task },
    access: { ...ACCESS, ...access },
    isolation: 'closed',
    sandboxHere: true,
    proxied: true,
    provider: 'Anthropic',
    model: { kind: 'login' },
    connections: [],
    sharedHosts: 12,
    credentialHosts: 0,
    refused: [],
    machineEntries: [],
    files: '/agents/reach-fixture/files',
    mcpUse: new Map(),
    routeUse: new Map(),
    sockets: [],
    ...facts,
  }
}

const items = (fixture: Fixture) => reachItems(factsOf(fixture))

function emptySetup(): NonNullable<Task['setup']> {
  return {
    planner: 'model',
    fallback_reason: null,
    packs_linked: [],
    packs_unlinked: [],
    mcp_disabled: [],
    withheld: [],
    ms: 0,
  }
}

const mcp = (fields: Partial<AccessItem>): Fixture => ({ access: { items: [accessItem('mcp', 'linear', fields)] } })

/** One fixture agent per reason, and the key of the item that must carry it. */
const CASES: Readonly<Record<ReachReason, [Fixture, string]>> = {
  default_off: [{ access: { items: [accessItem('ssh', 'db-1', { enabled: false })] } }, 'ssh:db-1'],
  credential_off: [
    { access: { items: [accessItem('ssh', 'db-1', { enabled: false, credential: false })] } },
    'ssh:db-1',
  ],
  own_off: [{ access: { items: [accessItem('pack', 'notes', { enabled: false, override: false })] } }, 'pack:notes'],
  held_by_starter: [
    {
      task: { delegated_by: 'starter', setup: { ...emptySetup(), withheld: ['MCP linear: beyond what Lead has'] } },
      access: { items: [accessItem('mcp', 'linear', { enabled: false, override: false })] },
    },
    'mcp:linear',
  ],
  no_token: [{ access: { github: { state: 'none' } } }, 'github'],
  no_role: [{ access: { aws: { state: 'no_role', profile: 'Ops' }, items: [accessItem('aws', 'aws')] } }, 'aws'],
  missing_key: [{ access: { items: [accessItem('ssh', 'db-1', { missing_key: ['db-1', 'jump'] })] } }, 'ssh:db-1'],
  no_login: [{ facts: { model: { kind: 'key', connection: null }, provider: 'OpenAI' } }, 'model'],
  sign_in: [mcp({ session: session({ status: 'needs-auth', sign_in: 'required' }) }), 'mcp:linear'],
  sign_in_expired: [mcp({ session: session({ status: 'failed', sign_in: 'again' }) }), 'mcp:linear'],
  not_connected: [mcp({ session: session({ status: 'failed' }) }), 'mcp:linear'],
  plugin_off: [
    mcp({ session: session({ status: 'not_loaded', plugin_off: { id: 'p1', name: 'Tracker' } }) }),
    'mcp:linear',
  ],
  runtime_lacks: [mcp({ unusable: 'Codex cannot use a server of this transport' }), 'mcp:linear'],
  values_outside: [mcp({ session: session({ status: 'not_in_sandbox' }) }), 'mcp:linear'],
  not_allowed: [
    { facts: { refused: [{ host: 'static.example.com', port: 443, count: 14 }] } },
    'host:static.example.com:443',
  ],
  not_http: [{}, 'net:other'],
  net_not_carried: [{ access: { items: [accessItem('nethost', 'staging-db')] } }, 'nethost:staging-db'],
  host_service: [{}, 'net:machine'],
  read_only: [{ task: { read_dirs: ['/work/skills'] } }, 'folder:/work/skills'],
  docker_unavailable: [
    { task: { docker: true }, access: { docker: { on: true, unavailable: 'no_engine', holders: [], stopped: null } } },
    'docker',
  ],
  control_level: [{ task: { workers: true, seti_control: 'off' } }, 'workers'],
  worker_starts_none: [{ task: { delegated_by: 'starter' } }, 'workers'],
  sandbox_off: [{ facts: { isolation: 'none', proxied: false } }, 'network'],
  sandbox_off_here: [{ facts: { isolation: 'none', proxied: false, sandboxHere: false } }, 'network'],
  host_network: [{ task: { host_network: true }, facts: { isolation: 'open' } }, 'net:other'],
  ssh_on_host_network: [
    { task: { host_network: true }, access: { items: [accessItem('ssh', 'db-1')] }, facts: { isolation: 'open' } },
    'ssh:db-1',
  ],
  no_tcp_bind: [{ task: { host_network: true }, facts: { isolation: 'open' } }, 'net:serve'],
  cloud_identity: [{ task: { host_network: true }, facts: { isolation: 'open' } }, 'net:cloud'],
  this_machine: [
    { facts: { refused: [{ host: 'localhost', port: 3000, count: 2, reason: 'machine' }] } },
    'machine:localhost:3000',
  ],
}

const find = (list: readonly ReachItem[], key: string): ReachItem => {
  const found = list.find((item) => item.key === key)
  if (found === undefined) {
    throw new Error(`no item ${key} in ${list.map((item) => item.key).join(', ')}`)
  }
  return found
}

describe('the reasons of an agent reach', () => {
  it.each(REACH_REASONS.map((code) => [code, ...CASES[code]] as const))('%s', (code, fixture, key) => {
    const item = find(items(fixture), key)
    expect(item.why?.code).toBe(code)
    expect(item.why?.text).not.toBe('')
    expect(item.state === 'on' && code !== 'read_only', 'only a read-only folder is on with a reason').toBe(false)
  })

  it('gives every item not plainly on one reason and exactly one lever, and no agent text', () => {
    for (const [fixture] of Object.values(CASES)) {
      for (const item of items(fixture)) {
        expect(item.state === 'on' || item.why !== null, item.key).toBe(true)
        expect(typeof item.lever.kind, item.key).toBe('string')
        expect(Array.isArray(item.lever), item.key).toBe(false)
        expect(JSON.stringify(item), item.key).not.toContain(PLANTED)
      }
    }
  })

  it('names the count, the hosts and the credential in the sentence', () => {
    expect(find(items(CASES.not_allowed[0]), 'host:static.example.com:443').why?.text).toBe(
      'Refused 14 times: not on its allowlist',
    )
    expect(find(items(CASES.missing_key[0]), 'ssh:db-1').why?.text).toBe('No key for db-1, jump')
    expect(find(items(CASES.credential_off[0]), 'ssh:db-1').why?.text).toBe('Off in its credential, Ops')
  })

  it('marks allowlist entries on this machine, and refusals of it, with no lever the agent may ask', () => {
    const machineEntries = [{ entry: 'localhost:3006', source: 'default' as const }]
    const listed = items({ access: { hosts: ['localhost:5173', 'api.example.com'] }, facts: { machineEntries } })
    expect(find(listed, 'host:localhost:5173')).toMatchObject({ state: 'limited', why: { code: 'this_machine' } })
    expect(find(listed, 'host:api.example.com')).toMatchObject({ state: 'on', why: null })
    expect(find(listed, 'machine:entry:localhost:3006')).toMatchObject({
      state: 'off',
      source: 'default',
      lever: { kind: 'page', page: 'sandbox' },
      agent_ask: null,
    })
    const refused = find(items(CASES.this_machine[0]), 'machine:localhost:3000')
    expect(refused).toMatchObject({ lever: { kind: 'none' }, agent_ask: null, ea_may: false })
    expect(refused.why?.text).toBe(MACHINE_REFUSAL)
  })

  it('marks what the agent may ask for and what the EA may change', () => {
    const refused = find(items(CASES.not_allowed[0]), 'host:static.example.com:443')
    expect(refused).toMatchObject({ agent_ask: 'allow_host', lever: { kind: 'allow_host', port: 443 } })
    expect(find(items(CASES.default_off[0]), 'ssh:db-1')).toMatchObject({ agent_ask: null, ea_may: false })
    expect(find(items(CASES.own_off[0]), 'pack:notes')).toMatchObject({ agent_ask: 'command', ea_may: true })
    expect(find(items({}), 'workers').ea_may).toBe(true)
    expect(find(items({}), 'seti_control').ea_may).toBe(false)
  })

  it('puts every group in order and leaves the sandbox items out of an agent outside it', () => {
    const groups = items({}).map((item) => item.group)
    expect([...new Set(groups)]).toEqual(['network', 'keys', 'files', 'seti', 'docker'])
    const outside = items({ facts: { isolation: 'none', proxied: false } })
    expect(outside.filter((item) => item.group === 'network').map((item) => item.key)).toEqual(['network'])
    expect(find(outside, 'model').state).toBe('host')
    expect(find(outside, 'folder:/').state).toBe('host')
  })

  it('points the sandbox at Host network for other protocols, which only the user turns on', () => {
    expect(find(items({}), 'net:other')).toMatchObject({
      lever: { kind: 'switch', key: 'host_network' },
      agent_ask: null,
      ea_may: false,
    })
    expect(find(items({ task: { runtime: 'codex' } }), 'net:other').lever).toEqual({ kind: 'none' })
  })

  it('shows an open agent its machine network, its allowlist and its refusals, and no Docker', () => {
    const refused = [{ host: 'static.example.com', port: 443, count: 2 }]
    const docker: DockerAccess = { on: false, unavailable: 'host_network', holders: [], stopped: null }
    const open = items({ task: { host_network: true }, access: { docker }, facts: { isolation: 'open', refused } })
    const network = open.filter((item) => item.group === 'network')
    expect(network.map((item) => item.key)).toEqual([
      'network',
      'allowlist',
      'net:other',
      'net:machine',
      'net:cloud',
      'net:serve',
      'host:static.example.com:443',
    ])
    expect(find(open, 'net:serve')).toMatchObject({ state: 'off', lever: { kind: 'switch', key: 'host_network' } })
    for (const key of ['network', 'net:other', 'net:machine', 'net:cloud']) {
      expect(find(open, key)).toMatchObject({ state: 'host', lever: { kind: 'switch', key: 'host_network' } })
    }
    expect(find(open, 'docker')).toMatchObject({ state: 'off', lever: { kind: 'switch', key: 'host_network' } })
    expect(find(open, 'model').state).toBe('on')
    expect(open.some((item) => item.key === 'folder:/')).toBe(false)
  })

  it('lists each network host in the network group by its switch, off by default', () => {
    const host = accessItem('nethost', 'staging-db', { detail: 'db.example.com, TCP 5432', enabled: false })
    const closed = items({ access: { items: [host] } })
    expect(find(closed, 'nethost:staging-db')).toMatchObject({
      group: 'network',
      state: 'off',
      why: { code: 'default_off' },
      lever: { kind: 'switch', key: 'nethost:staging-db' },
      agent_ask: null,
      ea_may: false,
    })
    const open = items({ task: { host_network: true }, access: { items: [host] }, facts: { isolation: 'open' } })
    expect(find(open, 'nethost:staging-db')).toMatchObject({ state: 'host', why: { code: 'host_network' } })
    const outside = items({ access: { items: [host] }, facts: { isolation: 'none', proxied: false } })
    expect(find(outside, 'nethost:staging-db').state).toBe('host')
  })

  it('names the port of a refused host in its key, name and Allow host', () => {
    const refused = [{ host: 'db.example.com', port: 8443, count: 2 }]
    expect(find(items({ facts: { refused } }), 'host:db.example.com:8443')).toMatchObject({
      name: 'db.example.com:8443',
      lever: { kind: 'allow_host', host: 'db.example.com', port: 8443 },
    })
  })

  it('shows saved runtime accounts without exposing the account identity', () => {
    const list = items({ facts: { model: { kind: 'chatgpt' }, provider: 'OpenAI' } })
    expect(find(list, 'model')).toMatchObject({ state: 'on', source: 'credential', detail: 'Saved ChatGPT login' })
  })

  it('gives the model, GitHub and each connection what their proxy routes counted', () => {
    const use = (requests: number) => ({ requests, writes: 1, last_day: '2026-12-12' })
    const connections = [{ id: 'c1', name: 'vendor', hosts: ['api.vendor.test'] }]
    const routeUse = new Map([
      ['model', use(90)],
      ['github', use(4)],
      ['connection:c1', use(7)],
    ])
    const list = items({ facts: { connections, routeUse } })
    expect(find(list, 'model').used).toEqual(use(90))
    expect(find(list, 'github').used).toEqual(use(4))
    expect(find(list, 'connection:c1').used).toEqual(use(7))
  })

  it('counts MCP use by server and leaves writes untold', () => {
    const used = { requests: 38, writes: null, last_day: '2026-12-12' }
    const list = items({ ...mcp({}), facts: { mcpUse: new Map([['linear', used]]) } })
    expect(find(list, 'mcp:linear')).toMatchObject({ state: 'on', why: null, used })
  })
})
