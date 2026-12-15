import type { ModContributions } from './mod-contributions.js'
import {
  capabilityAbout,
  describeCapability,
  type CapabilityAbout,
  type ModCapability,
  type ModCapabilityName,
  type ModManifest,
} from './mods.js'

/** One difference between what a mod holds and what a new version asks for, in plain words. */
export interface ModDiffEntry {
  /** The capability name, or the contribution point, such as views. */
  key: ModCapabilityName | keyof ModContributions
  text: string
}

/** added or widened entries need the user's consent; removed ones apply on their own. */
export interface ModCapabilityDiff {
  added: ModDiffEntry[]
  widened: ModDiffEntry[]
  /** Capabilities dropped or narrowed. */
  removed: ModDiffEntry[]
}

type Granted = Pick<ModManifest, 'capabilities' | 'contributes'>

/** No filter means every agent; a filter is within another that lists all of it. */
const agentsWithin = (next: readonly string[] | undefined, old: readonly string[] | undefined) =>
  old === undefined || old.length === 0 || (next !== undefined && next.length > 0 && within(next, old))

const within = (next: readonly string[], old: readonly string[]) => next.every((entry) => old.includes(entry))

const sameSet = (a: readonly string[], b: readonly string[]) => within(a, b) && within(b, a)

const providerKeys = (providers: readonly unknown[]) => providers.map((provider) => JSON.stringify(provider))

/** OAuth providers in `next` that the old grant does not hold exactly as they are. */
const newProviders = (next: Scope<'oauth.read'>, old: Scope<'oauth.read'>) => {
  const held = providerKeys(old.providers)
  return next.providers.filter((provider) => !held.includes(JSON.stringify(provider)))
}

type Scope<K extends ModCapabilityName> = Extract<ModCapability, { name: K }>
type Narrower = { [K in ModCapabilityName]: (next: Scope<K>, old: Scope<K>) => boolean }

/** Whether a new scope reaches no further than the old; a different glob or host is wider. */
const NARROWER: Narrower = {
  'tasks.read': (next, old) => agentsWithin(next.agents, old.agents),
  'agents.context': (next, old) => agentsWithin(next.agents, old.agents),
  'tasks.manage': (next, old) => within(next.actions, old.actions),
  'chat.post': (next, old) => (!next.public || old.public) && (!next.direct || old.direct),
  'files.read': (next, old) => agentsWithin(next.agents, old.agents) && within(next.paths, old.paths),
  'net.fetch': (next, old) => within(next.hosts, old.hosts),
  connection: (next, old) => old.variable === next.variable && within(next.hosts, old.hosts),
  'messaging.adapter': (next, old) => within(next.hosts, old.hosts),
  storage: () => true,
  notify: () => true,
  'seti.version': () => true,
  'workspaces.layout': () => true,
  'tasks.ask': () => true,
  'tasks.dream': () => true,
  'mcp.read': (next, old) => within(next.servers, old.servers),
  'oauth.read': (next, old) => newProviders(next, old).length === 0,
}

const narrowerOrEqual = <K extends ModCapabilityName>(next: Scope<K>, old: Scope<K>): boolean =>
  (NARROWER[next.name] as (next: Scope<K>, old: Scope<K>) => boolean)(next, old)

const extra = <T extends string>(next: readonly T[], old: readonly T[]) => next.filter((entry) => !old.includes(entry))

/** The new hosts of a widened host grant; null for a capability with no hosts to compare. */
function extraHosts(next: ModCapability, old: ModCapability): ModCapability | null {
  if (next.name === 'net.fetch' && old.name === 'net.fetch') {
    return { ...next, hosts: extra(next.hosts, old.hosts) }
  }
  if (next.name === 'connection' && old.name === 'connection' && old.variable === next.variable) {
    return { ...next, hosts: extra(next.hosts, old.hosts) }
  }
  if (next.name === 'messaging.adapter' && old.name === 'messaging.adapter') {
    return { ...next, hosts: extra(next.hosts, old.hosts) }
  }
  return null
}

/** The part of a widened scope that is new, so the consent view shows only the difference. */
function extraOf(next: ModCapability, old: ModCapability): ModCapability {
  const hosts = extraHosts(next, old)
  if (hosts !== null) {
    return hosts
  }
  if (next.name === 'mcp.read' && old.name === 'mcp.read') {
    return { ...next, servers: extra(next.servers, old.servers) }
  }
  if (next.name === 'oauth.read' && old.name === 'oauth.read') {
    return { ...next, providers: newProviders(next, old) }
  }
  if (next.name === 'tasks.manage' && old.name === 'tasks.manage') {
    return { ...next, actions: extra(next.actions, old.actions) }
  }
  if (next.name === 'files.read' && old.name === 'files.read' && agentsWithin(next.agents, old.agents)) {
    const paths = extra(next.paths, old.paths)
    return paths.length > 0 ? { ...next, paths } : next
  }
  return next
}

function capabilityDiff(old: Granted, next: Granted): ModCapabilityDiff {
  const diff: ModCapabilityDiff = { added: [], widened: [], removed: [] }
  const about: CapabilityAbout = capabilityAbout(next)
  for (const capability of next.capabilities) {
    const before = old.capabilities.find((entry): entry is typeof capability => entry.name === capability.name)
    const entry = { key: capability.name, text: describeCapability(capability, about) }
    if (before === undefined) {
      diff.added.push(entry)
    } else if (!narrowerOrEqual(capability, before)) {
      diff.widened.push({ key: capability.name, text: describeCapability(extraOf(capability, before), about) })
    } else if (JSON.stringify(capability) !== JSON.stringify(before)) {
      diff.removed.push(entry)
    }
  }
  for (const capability of old.capabilities) {
    if (!next.capabilities.some((entry) => entry.name === capability.name)) {
      diff.removed.push({ key: capability.name, text: describeCapability(capability, capabilityAbout(old)) })
    }
  }
  return diff
}

interface Reach {
  key: keyof ModContributions
  wider: string
  fewer: string
  /** The declaration reduced to what must not change. */
  of: (contributes: ModContributions) => string[]
}

/** The declarations whose growth lets a mod reach further. */
const REACH: readonly Reach[] = [
  {
    key: 'notifications',
    wider: 'Sends a new kind of notification',
    fewer: 'Sends fewer kinds of notification',
    of: (c) => c.notifications.map((kind) => kind.id),
  },
  {
    key: 'contextProviders',
    wider: 'Adds new or changed text to agents',
    fewer: 'Adds less text to agents',
    of: (c) => c.contextProviders.map((provider) => `${provider.id}\n${provider.text}`),
  },
  {
    key: 'views',
    wider: 'Shows a new view',
    fewer: 'Shows fewer views',
    of: (c) => c.views.map((view) => `${view.id}@${view.where}`),
  },
  {
    key: 'fileViewers',
    wider: 'Opens new kinds of files',
    fewer: 'Opens fewer kinds of files',
    of: (c) => c.fileViewers.map((viewer) => `${viewer.id}:${viewer.extensions.join(',')}:${String(viewer.text)}`),
  },
  {
    key: 'schedules',
    wider: 'Runs on a new or faster schedule',
    fewer: 'Runs on fewer schedules',
    of: (c) => c.schedules.map((entry) => `${entry.id}@${entry.every}`),
  },
  {
    key: 'taskEvents',
    wider: 'Hears new agent events',
    fewer: 'Hears fewer agent events',
    of: (c) => [...c.taskEvents],
  },
  {
    key: 'commands',
    wider: 'Offers new or changed commands to you, the EA or agents',
    fewer: 'Offers fewer commands',
    of: (c) =>
      c.commands.map((entry) =>
        JSON.stringify([entry.id, entry.title, entry.description, entry.for, entry.level, entry.changes, entry.args]),
      ),
  },
  {
    key: 'slashCommands',
    wider: 'Adds new or changed slash commands',
    fewer: 'Adds fewer slash commands',
    of: (c) => c.slashCommands.map((entry) => `${entry.name}>${entry.command ?? ''}`),
  },
  {
    key: 'messagingAdapters',
    wider: 'Describes the sends of a new or changed messaging service',
    fewer: 'Describes the sends of fewer messaging services',
    of: (c) => c.messagingAdapters.map((entry) => JSON.stringify(entry)),
  },
  {
    key: 'channelSources',
    wider: 'Takes a new channel source',
    fewer: 'Takes fewer channel sources',
    of: (c) => c.channelSources.map((source) => `${source.kind}:${source.id}`),
  },
]

/**
 * What a new manifest adds, widens or removes against what the mod was granted. Anything not
 * identical counts as wider, so in doubt Seti asks.
 */
export function diffCapabilities(old: Granted, next: Granted): ModCapabilityDiff {
  const diff = capabilityDiff(old, next)
  for (const reach of REACH) {
    const before = reach.of(old.contributes)
    const after = reach.of(next.contributes)
    if (!within(after, before)) {
      diff.widened.push({ key: reach.key, text: reach.wider })
    } else if (!sameSet(after, before)) {
      diff.removed.push({ key: reach.key, text: reach.fewer })
    }
  }
  return diff
}

/** Whether an update must wait for the user's consent. */
export const needsConsent = (diff: ModCapabilityDiff): boolean => diff.added.length + diff.widened.length > 0
