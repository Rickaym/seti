import os from 'node:os'
import {
  LOGIN_KINDS,
  LOGIN_NAMES,
  MOVING_KINDS,
  urlAllowed,
  type AccessItem,
  type AwsOutcome,
  type GitHubOutcome,
  type LoginKind,
  type MovingItem,
  type ReachedHost,
  type ReachLever,
  type Task,
} from '@seti/shared'
import { withinFolder } from './path-within.js'
import type { Tally } from './reach-evidence.js'
import { mountProblem, type MountRules } from './sandbox-mount-rules.js'

/** Everything the list is built from besides the scan: settings, names and counts, no value. */
export interface MovingFacts {
  task: Task
  tallies: readonly Tally[]
  /** Its GitHub and AWS as they would be in the sandbox, from its credential. */
  github: GitHubOutcome
  aws: AwsOutcome
  ssh: readonly AccessItem[]
  /** Allowlist entries its proxy lets through, shared, credential and own. */
  allowed: readonly string[]
  rules: MountRules
  /** Hosts its proxy let through in the window, where Proxy counted them. */
  reached: readonly ReachedHost[]
  /** Enabled MCP servers a sandbox leaves out for the keys in their config. */
  leftOut: readonly string[]
}

const LISTED = 40
const HTTPS_PORT = 443

const NO_LEVER: ReachLever = { kind: 'none' }
const CREDENTIALS: ReachLever = { kind: 'page', page: 'credentials' }
const HOST_NETWORK: ReachLever = { kind: 'switch', key: 'host_network' }

type Words = Pick<MovingItem, 'name' | 'why' | 'fix' | 'lever'>

const tilde = (dir: string) => {
  const home = os.homedir()
  return withinFolder(dir, home) ? `~${dir.slice(home.length)}` : dir
}

const LOGIN_WORDS: Readonly<Record<LoginKind, { why: string; fix: string }>> = {
  gh: { why: 'The sandbox hides your GitHub login', fix: 'A GitHub token in its credential, which gh and git use' },
  git_ssh: {
    why: 'Git over SSH to GitHub uses your keys, which the sandbox hides',
    fix: 'A GitHub token in its credential; GitHub remotes then go over https',
  },
  ssh_keys: {
    why: 'The sandbox hides your SSH keys',
    fix: "Its SSH hosts in its credential, keys in Seti's ssh-agent",
  },
  aws: { why: "The sandbox hides your AWS login and this machine's role", fix: 'An AWS role in its credential' },
  gcloud: {
    why: 'The sandbox hides your Google Cloud login',
    fix: 'A connection for the API it calls, in its credential',
  },
  az: { why: 'The sandbox hides your Azure login', fix: 'A connection for the API it calls, in its credential' },
  kubectl: {
    why: 'The sandbox hides your Kubernetes config',
    fix: 'A connection for the API it calls, in its credential',
  },
  registry: {
    why: 'The sandbox hides your package and registry tokens',
    fix: 'A connection for the registry, in its credential',
  },
  secrets: {
    why: 'The sandbox hides your stored passwords and tokens',
    fix: 'A connection, or ask_secret, for the one value it needs',
  },
}

const isLogin = (name: string): name is LoginKind => (LOGIN_KINDS as readonly string[]).includes(name)

function folderWords(tally: Tally, rules: MountRules): Words {
  const problem = mountProblem(tally.name, rules)
  const verb = tally.write ? 'It wrote here' : 'It read here'
  const why = `${verb}; the sandbox opens only its own folders and the ones you add`
  if (problem !== null) {
    return {
      name: tilde(tally.name),
      why,
      fix: `Move what it needs to a folder of its own: ${problem}`,
      lever: NO_LEVER,
    }
  }
  const lever: ReachLever = { kind: 'add_folder', path: tally.name, read_only: !tally.write }
  return { name: tilde(tally.name), why, fix: `Add folder, ${tally.write ? 'read-write' : 'read only'}`, lever }
}

function loginWords(name: string, facts: MovingFacts): Words | null {
  if (!isLogin(name)) {
    return null
  }
  const github = name === 'gh' || name === 'git_ssh'
  if ((github && facts.github.state === 'set') || (name === 'aws' && facts.aws.state === 'on')) {
    return null
  }
  return { name: LOGIN_NAMES[name], ...LOGIN_WORDS[name], lever: CREDENTIALS }
}

function sshWords(host: string, facts: MovingFacts): Words | null {
  const given = facts.ssh.find((item) => {
    const route = (item.detail ?? '').toLowerCase().split(/[\s@,:]+/)
    return item.id.toLowerCase() === host || route.includes(host)
  })
  if (given?.enabled === true && given.missing_key.length === 0) {
    return null
  }
  return {
    name: host,
    why: `SSH to ${host} uses your keys and config, which the sandbox hides`,
    fix: `${host} under SSH in its credential; Host network leaves SSH out`,
    lever: CREDENTIALS,
  }
}

function hostWords(name: string, facts: MovingFacts): Words | null {
  const at = name.lastIndexOf(':')
  const host = name.slice(0, at)
  const port = Number(name.slice(at + 1))
  const bracketed = host.includes(':') ? `[${host}]` : host
  if (urlAllowed(`https://${bracketed}:${String(port)}/`, facts.allowed)) {
    return null
  }
  return {
    name: port === HTTPS_PORT ? host : name,
    why: "Not on its allowlist, so the sandbox's proxy refuses it",
    fix: 'Allow host',
    lever: { kind: 'allow_host', host, port },
  }
}

const portName = (name: string) => (name === '0' ? 'a port' : `port ${name}`)

type FixedKind = 'docker' | 'listen' | 'service' | 'network' | 'seti'

const FIXED: Readonly<Record<FixedKind, (name: string) => Words>> = {
  docker: () => ({
    name: 'Docker',
    why: "This machine's Docker daemon stays outside every sandbox",
    fix: 'The sandbox with Docker on: an engine of its own, without Host network',
    lever: { kind: 'switch', key: 'sandbox' },
  }),
  listen: (name) => ({
    name: `Serving TCP ${portName(name)}`,
    why: 'Host network refuses a chosen TCP port',
    fix: 'The sandbox without Host network, which serves its own localhost',
    lever: NO_LEVER,
  }),
  service: (name) => ({
    name: `This machine's ${portName(name)}`,
    why: "Services on this machine are outside the sandbox's own network",
    fix: 'Host network, for a service here, over TCP; or Docker for a service of its own',
    lever: HOST_NETWORK,
  }),
  network: (name) => ({
    name,
    why: 'Only HTTP and HTTPS leave the sandbox',
    fix: 'Host network, for SIP or UDP',
    lever: HOST_NETWORK,
  }),
  seti: () => ({
    name: "Seti's data",
    why: "Seti's data, other agents' folders and transcripts stay hidden in every sandbox",
    fix: 'Nothing replaces it; agents read Seti through their Seti tools',
    lever: NO_LEVER,
  }),
}

function wordsOf(tally: Tally, facts: MovingFacts): Words | null {
  switch (tally.kind) {
    case 'folder':
      return folderWords(tally, facts.rules)
    case 'login':
      return loginWords(tally.name, facts)
    case 'ssh':
      return sshWords(tally.name, facts)
    case 'host':
      return hostWords(tally.name, facts)
    case 'docker':
    case 'listen':
    case 'service':
    case 'network':
    case 'seti':
      return FIXED[tally.kind](tally.name)
    case 'mcp':
    case 'blocked':
      return null
  }
}

/** Hosts its proxy let through that its allowlist no longer holds, as tallies of the scan. */
const reachedTallies = (facts: MovingFacts): Tally[] =>
  facts.reached.map((host) => ({
    kind: 'host',
    name: `${host.host}:${String(host.port)}`,
    write: false,
    count: host.requests,
    last_day: host.last_day,
  }))

function settingsItems(facts: MovingFacts): MovingItem[] {
  const base = { count: 0, last_day: null, write: false } as const
  const blocked = mountProblem(facts.task.cwd, facts.rules)
  const working: MovingItem[] =
    blocked === null
      ? []
      : [
          {
            ...base,
            key: 'blocked',
            kind: 'blocked',
            name: 'Working folder',
            why: `No sandbox opens it: ${blocked}`,
            fix: 'A working folder of its own',
            lever: NO_LEVER,
          },
        ]
  const servers = facts.leftOut.map((name): MovingItem => ({
    ...base,
    key: `mcp:${name}`,
    kind: 'mcp',
    name,
    why: 'Its config holds keys, which stay outside the sandbox',
    fix: 'Host on its card, or a sign-in',
    lever: { kind: 'page', page: 'mcp' },
  }))
  return [...working, ...servers]
}

const rank = (item: MovingItem) => (item.kind === 'blocked' ? -1 : MOVING_KINDS.indexOf(item.kind))

/**
 * What would change for the agent in the sandbox, each with its plain fix and that fix's lever:
 * what its tool calls and proxy used in the window that the sandbox refuses or hides, its MCP
 * servers with keys, and a working folder no sandbox opens. What keeps working is left out.
 */
export function movingItems(facts: MovingFacts): MovingItem[] {
  const seen = new Set<string>()
  const used = [...facts.tallies, ...reachedTallies(facts)].flatMap((tally): MovingItem[] => {
    const key = `${tally.kind}:${tally.name}`
    const words = seen.has(key) ? null : wordsOf(tally, facts)
    seen.add(key)
    return words === null
      ? []
      : [{ ...words, key, kind: tally.kind, count: tally.count, last_day: tally.last_day, write: tally.write }]
  })
  const items = [...settingsItems(facts), ...used].toSorted((a, b) =>
    rank(a) === rank(b) ? b.count - a.count : rank(a) - rank(b),
  )
  return items.slice(0, LISTED)
}
