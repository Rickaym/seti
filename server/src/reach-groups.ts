import path from 'node:path'
import {
  DEFAULT_SETI_CONTROL,
  DOCKER_UNAVAILABLE,
  dockerReason,
  namesMachine,
  reachTimes,
  REACH_GROUPS,
  reachWhy,
  type ReachGroup,
  type ReachItem,
  type ReachUse,
  type SocketClass,
} from '@seti/shared'
import { hostItem, NO_LEVER, outside, reachItem, switchOf, type ReachFacts } from './reach-facts.js'
import { keyItems, networkHostItems, toolItems } from './reach-items.js'
import { runsUnsandboxed } from './runtimes/capabilities.js'

const HTTPS_PORT = 443
const entries = (count: number) => `${String(count)} ${count === 1 ? 'entry' : 'entries'}`

/** What Host network opens and the one switch that closes it again; never offered to agents. */
const OPEN = {
  group: 'network',
  state: 'host',
  source: 'own',
  why: reachWhy('host_network'),
  lever: switchOf('host_network'),
} as const

function modeItem(facts: ReachFacts): ReachItem {
  const base = { key: 'network', group: 'network', name: 'Network' } as const
  if (facts.isolation === 'closed') {
    return reachItem({
      ...base,
      detail: 'Sandbox: its allowlist only',
      state: 'on',
      source: 'fixed',
      lever: switchOf('sandbox'),
    })
  }
  if (facts.isolation === 'open') {
    return reachItem({ ...base, ...OPEN, detail: "Host network: this machine's network, HTTP through its allowlist" })
  }
  return { ...hostItem(facts, base), detail: facts.proxied ? "No sandbox, HTTP through Seti's proxy" : 'No sandbox' }
}

function allowlistItems(facts: ReachFacts): ReachItem[] {
  const shared = reachItem({
    key: 'allowlist',
    group: 'network',
    name: 'Shared allowlist',
    detail: entries(facts.sharedHosts),
    state: 'on',
    source: 'default',
    lever: { kind: 'page', page: 'sandbox' },
  })
  const credential = reachItem({
    key: 'allowlist:credential',
    group: 'network',
    name: 'Credential allowlist',
    detail: `${entries(facts.credentialHosts)}, ${facts.access.profile.name}`,
    state: 'on',
    source: 'credential',
    lever: { kind: 'page', page: 'credentials' },
  })
  const own = facts.access.hosts.map((entry) =>
    reachItem({
      key: `host:${entry}`,
      group: 'network',
      name: entry,
      state: namesMachine(entry) ? 'limited' : 'on',
      source: 'own',
      ...(namesMachine(entry) ? { why: reachWhy('this_machine') } : {}),
      lever: switchOf(`host:${entry}`),
    }),
  )
  const listed = facts.machineEntries.map(({ entry, source }) =>
    reachItem({
      key: `machine:entry:${entry}`,
      group: 'network',
      name: entry,
      state: 'off',
      source,
      why: reachWhy('this_machine'),
      lever: { kind: 'page', page: source === 'default' ? 'sandbox' : 'credentials' },
    }),
  )
  return [shared, ...(facts.credentialHosts === 0 ? [] : [credential]), ...own, ...listed]
}

/** The hosts its proxy refused: off its allowlist, with the lever, or on the hard refuse list. */
const refusedItems = (facts: ReachFacts): ReachItem[] =>
  facts.refused.map(({ host, port, count, reason }) => {
    const name = port === HTTPS_PORT ? host : `${host}:${String(port)}`
    const base = { group: 'network', name, state: 'off' } as const
    if (reason === 'machine') {
      const why = reachWhy('this_machine')
      return reachItem({ ...base, key: `machine:${host}:${String(port)}`, source: 'fixed', why, lever: NO_LEVER })
    }
    return reachItem({
      ...base,
      key: `host:${host}:${String(port)}`,
      source: 'default',
      why: reachWhy('not_allowed', reachTimes(count)),
      lever: { kind: 'allow_host', host, port },
      agent_ask: 'allow_host',
    })
  })

/** What the sandbox keeps out whatever the allowlist says, and the hosts it refused. */
function closedItems(facts: ReachFacts): ReachItem[] {
  const fixedOff = { group: 'network', state: 'off', source: 'fixed' } as const
  return [
    reachItem({
      ...fixedOff,
      key: 'net:other',
      name: 'Other protocols',
      why: reachWhy('not_http'),
      lever: runsUnsandboxed(facts.task.runtime) ? switchOf('host_network') : NO_LEVER,
    }),
    reachItem({
      ...fixedOff,
      key: 'net:machine',
      name: "This machine's services",
      why: reachWhy('host_service'),
      lever: facts.task.docker ? NO_LEVER : switchOf('docker'),
      agent_ask: facts.task.docker ? null : 'command',
    }),
    ...refusedItems(facts),
  ]
}

/** Samples of its sockets in these classes in the window, as an item's use; null for none. */
function socketUse(facts: ReachFacts, classes: readonly SocketClass[]): ReachUse | null {
  const uses = facts.sockets.filter((use) => classes.includes(use.class))
  if (uses.length === 0) {
    return null
  }
  const lastDay = uses.map((use) => use.last_day).reduce((a, b) => (a > b ? a : b), '')
  return { requests: uses.reduce((sum, use) => sum + use.samples, 0), writes: null, last_day: lastDay }
}

/** What Host network opens beyond the sandbox, with its sampled use, and hosts still refused. */
const openItems = (facts: ReachFacts): ReachItem[] => [
  reachItem({
    ...OPEN,
    key: 'net:other',
    name: 'Other protocols',
    used: socketUse(facts, ['private', 'public', 'bound']),
  }),
  reachItem({ ...OPEN, key: 'net:machine', name: "This machine's services", used: socketUse(facts, ['loopback']) }),
  reachItem({
    ...OPEN,
    key: 'net:cloud',
    name: "This machine's cloud identity",
    why: reachWhy('cloud_identity'),
    used: socketUse(facts, ['metadata']),
  }),
  reachItem({ ...OPEN, key: 'net:serve', name: 'Chosen TCP ports', state: 'off', why: reachWhy('no_tcp_bind') }),
  ...refusedItems(facts),
]

function networkItems(facts: ReachFacts): ReachItem[] {
  switch (facts.isolation) {
    case 'closed':
      return [modeItem(facts), ...allowlistItems(facts), ...networkHostItems(facts), ...closedItems(facts)]
    case 'open':
      return [modeItem(facts), ...allowlistItems(facts), ...networkHostItems(facts), ...openItems(facts)]
    case 'none':
      return [modeItem(facts), ...networkHostItems(facts)]
  }
}

function modelItem(facts: ReachFacts): ReachItem {
  const base = { key: 'model', group: 'keys', name: facts.provider } as const
  if (!facts.proxied) {
    return hostItem(facts, base)
  }
  const { model } = facts
  const detail = {
    chatgpt: 'Saved ChatGPT login',
    claude: 'Saved Claude Code login',
    token: 'Long-lived token',
    login: "This machine's sign-in",
    none: null,
  }
  const named = model.kind === 'key' ? model.connection : detail[model.kind]
  return named === null
    ? reachItem({
        ...base,
        state: 'limited',
        source: 'fixed',
        why: reachWhy('no_login'),
        lever: { kind: 'page', page: 'runtimes' },
      })
    : reachItem({
        ...base,
        detail: named,
        state: 'on',
        source: model.kind === 'key' || model.kind === 'chatgpt' || model.kind === 'claude' ? 'credential' : 'fixed',
        lever: { kind: 'page', page: 'runtimes' },
        used: facts.routeUse.get('model') ?? null,
      })
}

function githubItem(facts: ReachFacts): ReachItem {
  const base = {
    key: 'github',
    group: 'keys',
    name: 'GitHub',
    source: 'credential',
    lever: { kind: 'page', page: 'credentials' },
  } as const
  const { github } = facts.access
  switch (github.state) {
    case 'host':
      return hostItem(facts, base)
    case 'none':
      return reachItem({ ...base, state: 'off', why: reachWhy('no_token') })
    case 'set':
      return reachItem({
        ...base,
        state: 'on',
        detail: [...(github.default ? ['every owner'] : []), ...github.owners].join(', '),
        used: facts.routeUse.get('github') ?? null,
      })
  }
}

function connectionItems(facts: ReachFacts): ReachItem[] {
  return facts.connections.map((connection) => {
    const base = {
      key: `connection:${connection.id}`,
      group: 'keys',
      name: connection.name,
      detail: connection.hosts.join(', '),
      source: 'credential',
      lever: { kind: 'page', page: 'credentials' },
    } as const
    const used = facts.routeUse.get(base.key) ?? null
    return facts.proxied
      ? reachItem({ ...base, state: 'on', used })
      : reachItem({ ...base, state: 'off', ...outside(facts) })
  })
}

const keysItems = (facts: ReachFacts): ReachItem[] => [
  modelItem(facts),
  githubItem(facts),
  ...connectionItems(facts),
  ...keyItems(facts),
]

function folder(dir: string, name: string, source: ReachItem['source']): ReachItem {
  const lever = source === 'own' ? switchOf(`folder:${dir}`) : NO_LEVER
  return reachItem({ key: `folder:${dir}`, group: 'files', name, detail: dir, state: 'on', source, lever })
}

function filesItems(facts: ReachFacts): ReachItem[] {
  const { task } = facts
  const repos = new Set(task.repos.map((repo) => repo.dir))
  const extra = [...repos, ...task.dirs].filter((dir, i, all) => dir !== task.cwd && all.indexOf(dir) === i)
  return [
    folder(task.cwd, 'Working folder', 'fixed'),
    folder(facts.files, 'Its files', 'fixed'),
    ...extra.map((dir) => folder(dir, path.basename(dir), repos.has(dir) ? 'fixed' : 'own')),
    ...task.read_dirs.map((dir) => ({ ...folder(dir, path.basename(dir), 'own'), why: reachWhy('read_only') })),
    ...(task.home_access
      ? [
          {
            ...folder('~', 'Home folders', 'own'),
            detail: 'Every top-level folder of the home',
            lever: switchOf('home_access'),
          },
        ]
      : []),
    ...(facts.isolation === 'none'
      ? [hostItem(facts, { key: 'folder:/', group: 'files', name: "Every folder of this machine's user" })]
      : []),
  ]
}

function workersItem(facts: ReachFacts): ReachItem {
  const { task } = facts
  const base = { key: 'workers', group: 'seti', name: 'Workers', ea_may: true, lever: switchOf('workers') } as const
  if (task.delegated_by !== null) {
    return reachItem({ ...base, state: 'off', source: 'fixed', why: reachWhy('worker_starts_none'), lever: NO_LEVER })
  }
  if (!task.workers) {
    return reachItem({ ...base, state: 'off', source: 'default', why: reachWhy('default_off') })
  }
  return task.seti_control === 'off'
    ? reachItem({
        ...base,
        state: 'limited',
        source: 'own',
        why: reachWhy('control_level'),
        lever: switchOf('seti_control'),
      })
    : reachItem({ ...base, state: 'on', source: 'own' })
}

function setiItems(facts: ReachFacts): ReachItem[] {
  const level = facts.task.seti_control
  const source = level === DEFAULT_SETI_CONTROL ? 'default' : 'own'
  const off = level === 'off'
  const offCode = source === 'own' ? 'own_off' : 'default_off'
  const control = reachItem({
    key: 'seti_control',
    group: 'seti',
    name: 'Seti control',
    detail: level,
    state: off ? 'off' : 'on',
    source,
    why: off ? reachWhy(offCode) : null,
    lever: switchOf('seti_control'),
  })
  return [control, workersItem(facts)]
}

function dockerItems(facts: ReachFacts): ReachItem[] {
  const { docker } = facts.access
  const base = { key: 'docker', group: 'docker', name: 'Docker', lever: switchOf('docker') } as const
  if (docker.unavailable === 'unsandboxed') {
    return [hostItem(facts, base)]
  }
  if (docker.unavailable === 'host_network') {
    const why = reachWhy('docker_unavailable', DOCKER_UNAVAILABLE.host_network)
    return [reachItem({ ...base, state: 'off', source: 'fixed', why, lever: switchOf('host_network') })]
  }
  const blocked = docker.unavailable === 'in_use' ? DOCKER_UNAVAILABLE.in_use : dockerReason(docker)
  if (!docker.on) {
    const cannot = docker.unavailable !== null && docker.unavailable !== 'in_use' && blocked !== null
    return [
      cannot
        ? reachItem({
            ...base,
            state: 'off',
            source: 'fixed',
            why: reachWhy('docker_unavailable', blocked),
            lever: NO_LEVER,
          })
        : reachItem({ ...base, state: 'off', source: 'default', why: reachWhy('default_off'), agent_ask: 'command' }),
    ]
  }
  return [
    blocked === null
      ? reachItem({ ...base, state: 'on', source: 'own' })
      : reachItem({
          ...base,
          state: 'limited',
          source: 'own',
          why: reachWhy('docker_unavailable', blocked),
          lever: docker.unavailable === null ? base.lever : NO_LEVER,
        }),
  ]
}

const BUILDERS: Readonly<Record<ReachGroup, (facts: ReachFacts) => ReachItem[]>> = {
  network: networkItems,
  keys: keysItems,
  tools: toolItems,
  files: filesItems,
  seti: setiItems,
  docker: dockerItems,
}

/** Every item of the agent's reach, group by group in their order. */
export const reachItems = (facts: ReachFacts): ReachItem[] => REACH_GROUPS.flatMap((group) => BUILDERS[group](facts))
