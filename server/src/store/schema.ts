import type { Db } from '../pg.js'
import {
  ACCESS_DEFAULTS,
  CREDENTIAL_ACCESS,
  CREDENTIAL_PROFILES,
  DEFAULT_CREDENTIAL_REGION,
  MCP_HOST_SERVERS,
  MCP_MARKS,
  MCP_MOD_MARKS,
  MCP_SELECTION,
  MCP_SLACK_CLIENTS,
} from './schema-access.js'
import { AGENT_GUIDE, SETI_GUIDE_PACK } from './schema-agent-guide.js'
import { ARCHIVE_FILES, REPEAT_GUARD, RESTART_RESUME, TASK_ARCHIVE } from './schema-archive.js'
import { TASK_ASIDE } from './schema-asides.js'
import { AUTH_NOTICES, SETI_AUTH, seedAuthSeen } from './schema-auth.js'
import { AWAY, AWAY_LAST_HOURS, AWAY_MODES, REQUEST_ACKS } from './schema-away.js'
import { BACKUP_RUNS } from './schema-backup.js'
import { CHANGE_REQUESTS } from './schema-change-requests.js'
import { CHANGELOG } from './schema-changelog.js'
import { COMPACT_RULES } from './schema-compact.js'
import { CONNECTION_BODY, CONNECTIONS, secretsToConnections } from './schema-connections.js'
import {
  recountTaskCosts,
  SECOND_OPINION_REVIEWS,
  TASK_COST_SESSION,
  TASK_SECOND_OPINION,
  TASK_SIDE_CHAT_COST,
} from './schema-cost.js'
import { CPU_CAPS } from './schema-cpu.js'
import { ANDROID_OVERRIDE, DEVICE_SHOW_NAMES, DEVICES, dropOfficialAndroidRow } from './schema-devices.js'
import { DISK_FLOOR, DISK_WATCH, ROOM_WAIT_RESOURCE } from './schema-disk.js'
import {
  DREAM_CLONE_SWEEP,
  DREAM_MEMORY_MEASURES,
  DREAM_NIGHTS,
  DREAM_PROMPT_VERSION,
  DREAM_PROPOSALS,
  DREAM_RUNS,
  DREAM_TIDIES,
} from './schema-dreams.js'
import {
  ATTENTION_TIERS,
  EA_CONTEXT_PACKS,
  EA_FORM_OF_ADDRESS,
  EA_ASK_WORD,
  EA_LANGUAGE,
  EA_INBOX,
  EA_INBOX_COALESCE,
  EA_INBOX_RELAYS,
  EA_PASS_TASKS_ON,
  EA_PROVIDER,
  EA_INBOX_URGENT,
  EA_INDEX,
  EA_JOIN_ON_OPEN,
  EA_REPLIES,
  EA_USAGE,
} from './schema-ea.js'
import { MESSAGE_EVENTS } from './schema-events.js'
import { FOLDER_SETTINGS_WATCH } from './schema-folder-settings.js'
import { FOLDER_SIZES, ROOT_SIZES } from './schema-folder-sizes.js'
import { INITIAL } from './schema-initial.js'
import { KNOWLEDGE } from './schema-knowledge.js'
import { MEMORY_CAPS } from './schema-memory.js'
import { MODEL_ENDPOINTS } from './schema-model-endpoints.js'
import { MOD_UPDATES_WAIT, MODS_RUNTIME } from './schema-mods-runtime.js'
import {
  BLOBS_ONE_STYLE,
  MOD_DOCUMENTS,
  MODS,
  PREVIEWS_MOD,
  REQUIRED_MODS,
  USER_THEME,
  WEATHER_LOOKUPS_OFF,
} from './schema-mods.js'
import { NODE_CURSORS, NODE_PROMPTS } from './schema-node.js'
import { NOTIFY_SCOPE, NOTIFICATIONS, PUSH_DELIVERY } from './schema-notifications.js'
import { POLICY_SHADOW, STARTER_RULE_DECLINES } from './schema-policy.js'
import { CHANNEL_EVENT_ROUTING, CHANNEL_RUN_DUE, POLLER_CHANNELS } from './schema-pollers.js'
import { PR_LIST_CACHE, TASK_PR_QUIET_UNTIL } from './schema-prs.js'
import { QUESTION_SECRETS, QUESTION_SERVER, QUESTIONS } from './schema-questions.js'
import { EGRESS_DAYS, SOCKET_DAYS } from './schema-reach.js'
import { DROP_ROUTINES, REMINDER_CHANNELS, REMINDER_CRON } from './schema-reminders.js'
import { SESSION_RESCRUB } from './schema-rescrub.js'
import { RESTART_CUTS } from './schema-restart.js'
import { PACK_KIND, retireBuiltinRoles, ROLE_RUNTIME, rolesToPacks } from './schema-roles.js'
import { AGENT_ROOT_MOVES } from './schema-root-moves.js'
import { MESSAGE_SEARCH, MESSAGE_SEARCH_STATS, MESSAGE_SEARCH_TALK, MESSAGE_TIME } from './schema-search.js'
import {
  CLAUDE_LOGINS,
  PERMISSION_REQUEST_CALL,
  PERMISSION_REQUEST_DESCRIPTION,
  PERMISSION_REQUEST_EDITED,
  PERMISSION_REQUEST_PRS,
  PERMISSION_REQUEST_CAUTION,
  PERMISSION_REQUEST_PLAIN,
  PERMISSION_REVIEW,
  PERMISSION_RULE_HITS,
  PERMISSION_TIMEOUT,
  PERMISSIONS,
  SANDBOX_AWS,
  SANDBOX_SSH,
  SECRET_ENV,
  SECRETS,
} from './schema-security.js'
import { CLIENT_SENDS } from './schema-sends.js'
import { TASK_WORKERS, workersLevelToSelf, workersSwitch } from './schema-seti-levels.js'
import { SHARED_TOOLS } from './schema-shared-tools.js'
import { PUBLIC_ADDRESSES, SHARE_FOLLOW, SHARE_LIVE, SHARE_PREVIEWS, SHARE_RENDER, SHARES } from './schema-shares.js'
import { SLACK_NAMES } from './schema-slack-names.js'
import { SOURCE_ITEM_BRANCHES, SOURCE_ITEMS } from './schema-sources.js'
import { loginsToHosts, SSH_HOST_KEYS } from './schema-ssh-keys.js'
import { importSshHosts, SSH_HOSTS } from './schema-ssh.js'
import { STORAGE_SETTINGS, WORK_FOLDER_CLAIMS } from './schema-storage.js'
import {
  AGENT_START,
  AGENT_WAITS,
  DROP_THINKING_ESTIMATES,
  OWN_PROMPT_INDEX,
  PERMISSION_MODE_AUTO,
  PR_HELD_INPUT,
  SUBTASK_PR,
  TASK_BYPASS_UNTIL,
  TASK_CLOSING_LINE,
  TASK_HOME_ACCESS,
  TASK_TURN_ENDED_AT,
  TASK_COLOR_HEX,
  TASK_DIRS,
  TASK_MODEL_FALLBACK,
  TASK_SETI_CONTROL,
  TASK_SETI_LEVEL,
  TASK_SETI_LEVEL_WORKERS,
  TASK_DIR_READ_ONLY,
  TASK_WORKTREE_BACKFILL,
  TRIM_SESSION_INIT,
  TASK_RUNTIME,
  CODEX_RULES_DECIDE_DEFAULT,
  CODEX_SETTINGS,
  GEMINI_SETTINGS,
  TASK_APPROVAL_CEILING,
  TASK_DELEGATED_BY,
  TASK_SESSION,
  TASK_DOCKER,
  TASK_HOST_NETWORK,
  TASK_ROOT,
  TASK_TURN_ORIGIN,
  TASK_UNSANDBOXED_PROXY,
  LIMIT_WAITS,
} from './schema-tasks.js'
import {
  EA_DOC_NO_DIRECT,
  TEAM_ACTIVE_HANDLE,
  TEAM_CHAT,
  TEAM_DIRECT,
  TEAM_MEMBER_DEAFENED,
  TEAM_MESSAGE_CLIENT_ID,
  TEAM_MESSAGE_SELF_HEADERS,
} from './schema-team.js'
import {
  CHANNEL_THREAD_SERVICE,
  DROP_FOLLOW_DEFAULTS,
  FOLLOW_ADDRESSEES,
  FOLLOW_LIFETIMES,
  FOLLOW_OPEN_UNTIL,
  MAIL_READ_ERRORS,
  THREAD_FOLLOWS,
  THREAD_READERS,
} from './schema-threads.js'
import { ACCOUNT_READINGS, TOOL_USAGE } from './schema-usage.js'
import { DROP_ESLINTCACHE_DEFAULT, WARM_CACHES } from './schema-warm-caches.js'
import {
  CHANNEL_SECRET_PENDING,
  CHANNEL_SENDER,
  CHANNEL_SOURCE_MODS,
  CHANNEL_SUBSCRIPTION_DELIVERY,
  CHANNEL_SUBSCRIPTIONS,
  EA_CHANNEL_MODE,
  WEBHOOK_CHANNELS,
  WEBHOOK_FILTERS,
} from './schema-webhooks.js'
import { WHATSAPP_NAMES } from './schema-whatsapp-names.js'
import { WORKSPACE_GRIDS, WORKSPACES } from './schema-workspaces.js'

/** A schema change; startup applies the pending ones in version order, all in one transaction. */
export interface Migration {
  version: number
  name: string
  sql: string
  /** Moves data SQL alone cannot, after `sql`, in the same transaction. */
  run?: (tx: Db) => Promise<void>
}

export const MIGRATIONS: readonly Migration[] = [
  { version: 1, name: 'initial', sql: INITIAL },
  { version: 2, name: 'ea_inbox', sql: EA_INBOX },
  { version: 3, name: 'ea_index', sql: EA_INDEX },
  { version: 4, name: 'team_chat', sql: TEAM_CHAT },
  { version: 5, name: 'subtask_pr', sql: SUBTASK_PR },
  { version: 7, name: 'ea_inbox_urgent', sql: EA_INBOX_URGENT },
  { version: 8, name: 'webhook_channels', sql: WEBHOOK_CHANNELS },
  { version: 9, name: 'task_archive', sql: TASK_ARCHIVE },
  { version: 10, name: 'drop_thinking_estimates', sql: DROP_THINKING_ESTIMATES },
  { version: 11, name: 'secrets', sql: SECRETS },
  { version: 12, name: 'sandbox_aws', sql: SANDBOX_AWS },
  { version: 13, name: 'sandbox_ssh', sql: SANDBOX_SSH },
  { version: 14, name: 'channel_secret_pending', sql: CHANNEL_SECRET_PENDING },
  { version: 15, name: 'task_dirs', sql: TASK_DIRS + TASK_WORKTREE_BACKFILL },
  { version: 16, name: 'task_pinned', sql: 'ALTER TABLE task ADD COLUMN pinned BOOLEAN NOT NULL DEFAULT false;' },
  { version: 17, name: 'ea_join_on_open', sql: EA_JOIN_ON_OPEN },
  { version: 18, name: 'channel_subscriptions', sql: CHANNEL_SUBSCRIPTIONS },
  { version: 19, name: 'poller_channels', sql: POLLER_CHANNELS },
  { version: 20, name: 'mcp_selection', sql: MCP_SELECTION },
  { version: 21, name: 'credential_profiles', sql: CREDENTIAL_PROFILES },
  { version: 22, name: 'agent_guide', sql: AGENT_GUIDE },
  { version: 23, name: 'seti_guide_pack', sql: SETI_GUIDE_PACK },
  { version: 24, name: 'access_defaults', sql: ACCESS_DEFAULTS },
  { version: 25, name: 'agent_start', sql: AGENT_START },
  { version: 26, name: 'ssh_hosts', sql: SSH_HOSTS, run: importSshHosts },
  { version: 27, name: 'warm_caches', sql: WARM_CACHES },
  { version: 28, name: 'drop_eslintcache_default', sql: DROP_ESLINTCACHE_DEFAULT },
  { version: 29, name: 'message_search', sql: MESSAGE_SEARCH },
  { version: 30, name: 'task_role', sql: 'ALTER TABLE task ADD COLUMN role TEXT;' },
  { version: 31, name: 'roles_as_packs', sql: PACK_KIND, run: rolesToPacks },
  { version: 32, name: 'ea_context_packs', sql: EA_CONTEXT_PACKS },
  { version: 33, name: 'memory_caps', sql: MEMORY_CAPS },
  { version: 34, name: 'team_delivery_now', sql: "UPDATE team_delivery SET mode = 'now' WHERE mode = 'interrupt';" },
  { version: 35, name: 'task_seti_control', sql: TASK_SETI_CONTROL },
  { version: 36, name: 'task_color', sql: 'ALTER TABLE task ADD COLUMN color TEXT;' },
  { version: 37, name: 'task_color_hex', sql: TASK_COLOR_HEX },
  { version: 38, name: 'task_cost_session', sql: TASK_COST_SESSION, run: recountTaskCosts },
  { version: 39, name: 'claude_logins', sql: CLAUDE_LOGINS },
  { version: 40, name: 'workspaces', sql: WORKSPACES },
  { version: 41, name: 'notifications', sql: NOTIFICATIONS },
  { version: 42, name: 'task_status_line', sql: 'ALTER TABLE task ADD status_line TEXT, ADD status_line_at TEXT;' },
  { version: 43, name: 'agent_waits', sql: AGENT_WAITS },
  { version: 44, name: 'workspace_grids', sql: WORKSPACE_GRIDS },
  { version: 45, name: 'task_unseen', sql: 'ALTER TABLE task ADD COLUMN unseen BOOLEAN NOT NULL DEFAULT false;' },
  { version: 46, name: 'task_asking', sql: 'ALTER TABLE task ADD COLUMN asking BOOLEAN NOT NULL DEFAULT false;' },
  { version: 47, name: 'team_message_self_headers', sql: TEAM_MESSAGE_SELF_HEADERS },
  { version: 48, name: 'ea_channel_mode', sql: EA_CHANNEL_MODE },
  { version: 51, name: 'permissions', sql: PERMISSIONS },
  { version: 52, name: 'seti_auth', sql: SETI_AUTH },
  { version: 53, name: 'devices', sql: DEVICES },
  { version: 54, name: 'reminder_channels', sql: REMINDER_CHANNELS },
  { version: 55, name: 'android_override', sql: ANDROID_OVERRIDE, run: dropOfficialAndroidRow },
  { version: 56, name: 'permission_mode_auto', sql: PERMISSION_MODE_AUTO },
  { version: 57, name: 'message_search_talk', sql: MESSAGE_SEARCH_TALK },
  { version: 58, name: 'ssh_host_keys', sql: SSH_HOST_KEYS, run: loginsToHosts },
  { version: 59, name: 'archive_files', sql: ARCHIVE_FILES },
  { version: 60, name: 'changelog', sql: CHANGELOG },
  { version: 61, name: 'compact_rules', sql: COMPACT_RULES },
  { version: 62, name: 'secret_env', sql: SECRET_ENV },
  { version: 63, name: 'client_sends', sql: CLIENT_SENDS },
  { version: 64, name: 'channel_run_due', sql: CHANNEL_RUN_DUE },
  { version: 65, name: 'channel_event_routing', sql: CHANNEL_EVENT_ROUTING },
  { version: 66, name: 'task_message_created', sql: MESSAGE_TIME },
  { version: 67, name: 'pr_held_input', sql: PR_HELD_INPUT },
  { version: 68, name: 'shares', sql: SHARES },
  { version: 69, name: 'cpu_caps', sql: CPU_CAPS },
  { version: 70, name: 'share_previews', sql: SHARE_PREVIEWS },
  { version: 71, name: 'task_bypass_until', sql: TASK_BYPASS_UNTIL },
  { version: 72, name: 'device_show_names', sql: DEVICE_SHOW_NAMES },
  { version: 73, name: 'drop_routines', sql: DROP_ROUTINES },
  { version: 74, name: 'reminder_cron', sql: REMINDER_CRON },
  { version: 75, name: 'task_side_chat_cost', sql: TASK_SIDE_CHAT_COST },
  { version: 76, name: 'task_seti_level', sql: TASK_SETI_LEVEL },
  { version: 77, name: 'change_requests', sql: CHANGE_REQUESTS },
  { version: 78, name: 'connections', sql: CONNECTIONS, run: secretsToConnections },
  { version: 79, name: 'task_message_own_prompt', sql: OWN_PROMPT_INDEX },
  { version: 80, name: 'team_direct', sql: TEAM_DIRECT },
  { version: 81, name: 'ea_doc_no_direct', sql: EA_DOC_NO_DIRECT },
  { version: 82, name: 'ea_replies', sql: EA_REPLIES },
  { version: 83, name: 'mods', sql: MODS },
  { version: 84, name: 'user_theme', sql: USER_THEME },
  { version: 85, name: 'channel_source_mods', sql: CHANNEL_SOURCE_MODS },
  { version: 86, name: 'mods_runtime', sql: MODS_RUNTIME },
  { version: 87, name: 'previews_mod', sql: PREVIEWS_MOD },
  { version: 88, name: 'required_mods', sql: REQUIRED_MODS },
  { version: 89, name: 'task_closing_line', sql: TASK_CLOSING_LINE },
  { version: 90, name: 'ea_usage', sql: EA_USAGE },
  { version: 91, name: 'ea_inbox_coalesce', sql: EA_INBOX_COALESCE },
  { version: 92, name: 'attention_tiers', sql: ATTENTION_TIERS },
  { version: 93, name: 'restart_resume', sql: RESTART_RESUME },
  { version: 94, name: 'blobs_one_style', sql: BLOBS_ONE_STYLE },
  { version: 95, name: 'ea_form_of_address', sql: EA_FORM_OF_ADDRESS },
  { version: 96, name: 'trim_session_init', sql: TRIM_SESSION_INIT },
  { version: 97, name: 'repeat_guard', sql: REPEAT_GUARD },
  { version: 98, name: 'knowledge', sql: KNOWLEDGE },
  { version: 99, name: 'questions', sql: QUESTIONS },
  { version: 100, name: 'question_secrets', sql: QUESTION_SECRETS },
  { version: 101, name: 'task_aside', sql: TASK_ASIDE },
  { version: 102, name: 'task_model_fallback', sql: TASK_MODEL_FALLBACK },
  { version: 103, name: 'ea_language', sql: EA_LANGUAGE },
  { version: 104, name: 'permission_review', sql: PERMISSION_REVIEW },
  { version: 105, name: 'pr_list_cache', sql: PR_LIST_CACHE },
  { version: 106, name: 'shared_tools', sql: SHARED_TOOLS },
  { version: 107, name: 'channel_subscription_delivery', sql: CHANNEL_SUBSCRIPTION_DELIVERY },
  { version: 108, name: 'permission_timeout', sql: PERMISSION_TIMEOUT },
  { version: 109, name: 'restart_cuts', sql: RESTART_CUTS },
  { version: 110, name: 'task_home_access', sql: TASK_HOME_ACCESS },
  { version: 111, name: 'notify_scope', sql: NOTIFY_SCOPE },
  { version: 112, name: 'channel_sender', sql: CHANNEL_SENDER },
  { version: 113, name: 'task_turn_ended_at', sql: TASK_TURN_ENDED_AT },
  { version: 114, name: 'team_active_handle', sql: TEAM_ACTIVE_HANDLE },
  { version: 116, name: 'webhook_filters', sql: WEBHOOK_FILTERS },
  { version: 117, name: 'storage_settings', sql: STORAGE_SETTINGS },
  { version: 118, name: 'message_events', sql: MESSAGE_EVENTS },
  { version: 119, name: 'policy_shadow', sql: POLICY_SHADOW },
  { version: 120, name: 'node_cursors', sql: NODE_CURSORS },
  { version: 121, name: 'node_prompts', sql: NODE_PROMPTS },
  { version: 122, name: 'dream_runs', sql: DREAM_RUNS },
  { version: 123, name: 'dream_nights', sql: DREAM_NIGHTS },
  { version: 124, name: 'dream_proposals', sql: DREAM_PROPOSALS },
  { version: 125, name: 'task_runtime', sql: TASK_RUNTIME },
  { version: 126, name: 'codex_settings', sql: CODEX_SETTINGS },
  { version: 127, name: 'task_approval_ceiling', sql: TASK_APPROVAL_CEILING },
  { version: 128, name: 'codex_rules_decide_default', sql: CODEX_RULES_DECIDE_DEFAULT },
  { version: 129, name: 'task_second_opinion', sql: TASK_SECOND_OPINION },
  { version: 130, name: 'connection_body', sql: CONNECTION_BODY },
  { version: 131, name: 'second_opinion_reviews', sql: SECOND_OPINION_REVIEWS },
  { version: 132, name: 'task_delegated_by', sql: TASK_DELEGATED_BY },
  { version: 133, name: 'role_runtime', sql: ROLE_RUNTIME },
  { version: 134, name: 'task_session', sql: TASK_SESSION },
  { version: 135, name: 'folder_settings_watch', sql: FOLDER_SETTINGS_WATCH },
  { version: 136, name: 'dream_prompt_version', sql: DREAM_PROMPT_VERSION },
  { version: 137, name: 'share_live', sql: SHARE_LIVE },
  { version: 138, name: 'thread_follows', sql: THREAD_FOLLOWS },
  { version: 139, name: 'share_render', sql: SHARE_RENDER },
  { version: 140, name: 'slack_names', sql: SLACK_NAMES },
  { version: 141, name: 'permission_request_edited', sql: PERMISSION_REQUEST_EDITED },
  { version: 142, name: 'credential_access', sql: CREDENTIAL_ACCESS },
  { version: 143, name: 'dream_tidies', sql: DREAM_TIDIES },
  { version: 144, name: 'permission_request_prs', sql: PERMISSION_REQUEST_PRS },
  { version: 145, name: 'no_builtin_roles', sql: '', run: retireBuiltinRoles },
  { version: 146, name: 'permission_request_description', sql: PERMISSION_REQUEST_DESCRIPTION },
  { version: 147, name: 'source_items', sql: SOURCE_ITEMS },
  { version: 148, name: 'ea_ask_word', sql: EA_ASK_WORD },
  { version: 149, name: 'session_rescrub', sql: SESSION_RESCRUB },
  { version: 150, name: 'ea_inbox_relays', sql: EA_INBOX_RELAYS },
  { version: 151, name: 'gemini_settings', sql: GEMINI_SETTINGS },
  { version: 152, name: 'permission_request_call', sql: PERMISSION_REQUEST_CALL },
  { version: 153, name: 'source_item_branches', sql: SOURCE_ITEM_BRANCHES },
  { version: 154, name: 'mcp_host_servers', sql: MCP_HOST_SERVERS },
  { version: 155, name: 'permission_request_caution', sql: PERMISSION_REQUEST_CAUTION },
  { version: 156, name: 'task_dir_read_only', sql: TASK_DIR_READ_ONLY },
  { version: 157, name: 'public_addresses', sql: PUBLIC_ADDRESSES },
  { version: 158, name: 'tool_usage', sql: TOOL_USAGE },
  { version: 159, name: 'permission_request_plain', sql: PERMISSION_REQUEST_PLAIN },
  { version: 160, name: 'share_follow', sql: SHARE_FOLLOW },
  { version: 161, name: 'task_seti_level_workers', sql: TASK_SETI_LEVEL_WORKERS },
  { version: 162, name: 'workers_level_to_self', sql: '', run: workersLevelToSelf },
  { version: 163, name: 'mcp_slack_clients', sql: MCP_SLACK_CLIENTS },
  { version: 164, name: 'question_server', sql: QUESTION_SERVER },
  { version: 165, name: 'whatsapp_names', sql: WHATSAPP_NAMES },
  { version: 166, name: 'channel_thread_service', sql: CHANNEL_THREAD_SERVICE },
  { version: 167, name: 'thread_readers', sql: THREAD_READERS },
  { version: 168, name: 'ea_pass_tasks_on', sql: EA_PASS_TASKS_ON },
  { version: 169, name: 'disk_watch', sql: DISK_WATCH },
  { version: 170, name: 'work_folder_claims', sql: WORK_FOLDER_CLAIMS },
  { version: 171, name: 'model_endpoints', sql: MODEL_ENDPOINTS },
  { version: 172, name: 'follow_lifetimes', sql: FOLLOW_LIFETIMES },
  { version: 173, name: 'follow_addressees', sql: FOLLOW_ADDRESSEES },
  { version: 174, name: 'drop_follow_defaults', sql: DROP_FOLLOW_DEFAULTS },
  { version: 175, name: 'mail_read_errors', sql: MAIL_READ_ERRORS },
  { version: 176, name: 'task_workers_switch', sql: TASK_WORKERS, run: workersSwitch },
  { version: 177, name: 'push_delivery', sql: PUSH_DELIVERY },
  { version: 178, name: 'dream_memory_measures', sql: DREAM_MEMORY_MEASURES },
  { version: 179, name: 'mod_documents', sql: MOD_DOCUMENTS },
  { version: 180, name: 'away', sql: AWAY },
  { version: 181, name: 'folder_sizes', sql: FOLDER_SIZES },
  { version: 182, name: 'follow_open_until', sql: FOLLOW_OPEN_UNTIL },
  { version: 183, name: 'request_acks', sql: REQUEST_ACKS },
  { version: 184, name: 'away_modes', sql: AWAY_MODES },
  { version: 185, name: 'weather_lookups_off', sql: WEATHER_LOOKUPS_OFF },
  { version: 186, name: 'task_docker', sql: TASK_DOCKER },
  { version: 187, name: 'task_unsandboxed_proxy', sql: TASK_UNSANDBOXED_PROXY },
  { version: 188, name: 'dream_clone_sweep', sql: DREAM_CLONE_SWEEP },
  { version: 189, name: 'task_root', sql: TASK_ROOT },
  { version: 190, name: 'root_sizes', sql: ROOT_SIZES },
  { version: 191, name: 'default_credential_region', sql: DEFAULT_CREDENTIAL_REGION },
  { version: 192, name: 'agent_root_moves', sql: AGENT_ROOT_MOVES },
  { version: 193, name: 'starter_rule_declines', sql: STARTER_RULE_DECLINES },
  { version: 194, name: 'team_message_client_id', sql: TEAM_MESSAGE_CLIENT_ID },
  { version: 195, name: 'account_readings', sql: ACCOUNT_READINGS },
  { version: 196, name: 'limit_waits', sql: LIMIT_WAITS },
  { version: 197, name: 'task_turn_origin', sql: TASK_TURN_ORIGIN },
  { version: 198, name: 'disk_floor', sql: DISK_FLOOR },
  { version: 199, name: 'task_pr_quiet_until', sql: TASK_PR_QUIET_UNTIL },
  { version: 200, name: 'permission_rule_hits', sql: PERMISSION_RULE_HITS },
  { version: 201, name: 'backup_runs', sql: BACKUP_RUNS },
  { version: 202, name: 'room_wait_resource', sql: ROOM_WAIT_RESOURCE },
  { version: 203, name: 'ea_provider', sql: EA_PROVIDER },
  { version: 204, name: 'egress_days', sql: EGRESS_DAYS },
  { version: 205, name: 'task_host_network', sql: TASK_HOST_NETWORK },
  { version: 206, name: 'mcp_marks', sql: MCP_MARKS },
  { version: 207, name: 'mod_updates_wait', sql: MOD_UPDATES_WAIT },
  { version: 208, name: 'mcp_mod_marks', sql: MCP_MOD_MARKS },
  { version: 209, name: 'socket_days', sql: SOCKET_DAYS },
  { version: 210, name: 'team_member_deafened', sql: TEAM_MEMBER_DEAFENED },
  { version: 211, name: 'auth_notices', sql: AUTH_NOTICES, run: seedAuthSeen },
  { version: 212, name: 'away_last_hours', sql: AWAY_LAST_HOURS },
  { version: 213, name: 'message_search_stats', sql: MESSAGE_SEARCH_STATS },
]
