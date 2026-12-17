import type { AnalyticsActor, AnalyticsEventName, AnalyticsProps, AuditKind } from '@seti/shared'
import { countDropped, track } from './track.js'

type Mapped = { [N in AnalyticsEventName]: { event: N; props: AnalyticsProps<N> } }[AnalyticsEventName]

const agent = (action: AnalyticsProps<'agent_action'>['action']): Mapped => ({
  event: 'agent_action',
  props: { action },
})
const setting = (area: AnalyticsProps<'setting_changed'>['area']): Mapped => ({
  event: 'setting_changed',
  props: { area },
})
const auth = (action: AnalyticsProps<'auth_event'>['action']): Mapped => ({ event: 'auth_event', props: { action } })
const mod = (action: AnalyticsProps<'mod_event'>['action']): Mapped => ({ event: 'mod_event', props: { action } })
const dream = (action: AnalyticsProps<'dream_event'>['action']): Mapped => ({ event: 'dream_event', props: { action } })
const storage = (action: AnalyticsProps<'storage_event'>['action']): Mapped => ({
  event: 'storage_event',
  props: { action },
})
const system = (action: AnalyticsProps<'system_event'>['action']): Mapped => ({
  event: 'system_event',
  props: { action },
})
const terminal = (kind: 'agent' | 'host', action: 'opened' | 'closed'): Mapped => ({
  event: 'terminal_event',
  props: { kind, action },
})

/**
 * The audit kinds that count as usage, each as a catalogue event. Only the kind is read, never
 * the record's summary or detail, so nothing an audit record holds about a subject is kept.
 */
const AUDITED = {
  'task.message_sent': { event: 'message_sent', props: {} },
  'task.stopped': agent('stop'),
  'task.session_restarted': agent('restart'),
  'task.archived': agent('archive'),
  'task.unarchived': agent('unarchive'),
  'task.deleted': agent('delete'),
  'task.rewound': agent('rewind'),
  'task.renamed': agent('rename'),
  'task.pinned_changed': agent('pin'),
  'task.color_changed': agent('recolor'),
  'task.workspace_changed': agent('move'),
  'task.runtime_changed': agent('runtime_change'),
  'task.access_changed': agent('access_change'),
  'task.role_changed': agent('role_change'),
  'task.bypass_on': agent('bypass_on'),
  'task.side_chat': agent('side_chat'),
  'task.queued_message_removed': agent('unqueue'),
  'task.process_stopped': agent('process_stop'),
  'task.files_attached': agent('attach'),
  'task.terminal_opened': terminal('agent', 'opened'),
  'task.terminal_closed': terminal('agent', 'closed'),
  'system.terminal_opened': terminal('host', 'opened'),
  'system.terminal_closed': terminal('host', 'closed'),
  'task.file_saved': { event: 'file_event', props: { action: 'saved' } },
  'task.file_shared': { event: 'file_event', props: { action: 'shared' } },
  'task.file_pinned': { event: 'file_event', props: { action: 'pinned' } },
  'task.pr_linked': { event: 'pr_event', props: { action: 'linked' } },
  'task.pr_unlinked': { event: 'pr_event', props: { action: 'unlinked' } },
  'dream.started': dream('started'),
  'dream.ended': dream('ended'),
  'dream.night_ended': dream('night_ended'),
  'dream.night_missed': dream('night_missed'),
  'dream.reverted': dream('reverted'),
  'dream.tidy_undone': dream('tidy_undone'),
  'dream.restored': dream('restored'),
  'task.storage_cleaned': storage('agent_cleaned'),
  'system.orphans_removed': storage('orphans_removed'),
  'system.docker_pruned': storage('docker_pruned'),
  'system.storage_swept': storage('swept'),
  'system.backup_created': storage('backup_created'),
  'system.backup_failed': storage('backup_failed'),
  'mod.enabled': mod('enabled'),
  'mod.disabled': mod('disabled'),
  'mod.installed': mod('installed'),
  'mod.updated': mod('updated'),
  'mod.uninstalled': mod('uninstalled'),
  'mod.rolled_back': mod('rolled_back'),
  'mod.paused': mod('paused'),
  'mod.settings_changed': mod('settings_changed'),
  'mod.action_run': mod('action_run'),
  'system.signin': auth('signin'),
  'system.signin_failed': auth('signin_failed'),
  'system.signout': auth('signout'),
  'system.stepped_up': auth('stepped_up'),
  'system.local_signin': auth('local_signin'),
  'system.passkey_added': auth('passkey_added'),
  'system.passkey_removed': auth('passkey_removed'),
  'system.device_paired': auth('device_paired'),
  'system.device_revoked': auth('device_revoked'),
  'system.sandbox_changed': setting('sandbox'),
  'system.theme_changed': setting('theme'),
  'system.name_changed': setting('name'),
  'system.access_default_changed': setting('access_default'),
  'system.notifications_changed': setting('notifications'),
  'system.permission_rule_added': setting('permission_rules'),
  'system.permission_rule_removed': setting('permission_rules'),
  'system.permission_timeout_changed': setting('permission_timeout'),
  'system.auto_archive_changed': setting('auto_archive'),
  'system.compact_changed': setting('compaction'),
  'system.memory_cap_changed': setting('memory_cap'),
  'system.cpu_cap_changed': setting('cpu_cap'),
  'system.storage_schedule_changed': setting('storage_schedule'),
  'system.away_changed': setting('away'),
  'system.connection_created': setting('connections'),
  'system.connection_changed': setting('connections'),
  'system.connection_deleted': setting('connections'),
  'system.secret_set': setting('secrets'),
  'system.secret_cleared': setting('secrets'),
  'system.ssh_host_created': setting('ssh'),
  'system.ssh_host_changed': setting('ssh'),
  'system.ssh_host_deleted': setting('ssh'),
  'system.ssh_key_added': setting('ssh'),
  'system.ssh_key_removed': setting('ssh'),
  'system.network_host_created': setting('network_hosts'),
  'system.network_host_changed': setting('network_hosts'),
  'system.network_host_deleted': setting('network_hosts'),
  'system.channel_created': setting('channels'),
  'system.channel_changed': setting('channels'),
  'system.channel_deleted': setting('channels'),
  'system.sharing_changed': setting('sharing'),
  'system.public_address_changed': setting('sharing'),
  'system.auth_enforcement_changed': setting('sign_in'),
  'system.analytics_changed': setting('analytics'),
  'system.runtime_changed': setting('runtimes'),
  'dream.settings_changed': setting('dreaming'),
  'system.started': system('started'),
  'system.stopping': system('stopping'),
  'system.upgrade_started': system('upgrade_started'),
  'system.upgrade_ended': system('upgrade_ended'),
  'system.disk_floor_crossed': system('disk_floor_crossed'),
  'system.memory_floor_crossed': system('memory_floor_crossed'),
} satisfies Partial<Record<AuditKind, Mapped>>

const USAGE = new Map<string, Mapped>(Object.entries(AUDITED))

/** The actor an audit record names, for work no request started; a mod's is `mod`. */
const actorOf = (actor: string): AnalyticsActor => {
  if (actor.startsWith('mod:')) {
    return 'mod'
  }
  return actor === 'user' || actor === 'agent' || actor === 'ea' ? actor : 'system'
}

/**
 * Counts a committed audited change that is usage, by its kind alone (ANL-11). It never throws,
 * so analytics can never abort, slow or reorder an audited write; a failure counts as a drop.
 */
export function trackAudited(kind: string, actor: string): void {
  try {
    const mapped = USAGE.get(kind)
    if (mapped !== undefined) {
      track(mapped.event, mapped.props, { outside: actorOf(actor) })
    }
  } catch {
    countDropped()
  }
}
