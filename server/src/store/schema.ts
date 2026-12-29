import type { Migration } from './migration.js'
import {
  CREDENTIAL_ACCESS,
  DEFAULT_CREDENTIAL_REGION,
  MCP_HOST_SERVERS,
  MCP_MARKS,
  MCP_MOD_MARKS,
  MCP_SLACK_CLIENTS,
} from './schema-access.js'
import { ANALYTICS } from './schema-analytics.js'
import { TASK_ASIDE } from './schema-asides.js'
import { AUTH_NOTICES, seedAuthSeen } from './schema-auth.js'
import { AWAY, AWAY_LAST_HOURS, AWAY_MODES, REQUEST_ACKS } from './schema-away.js'
import { BACKUP_RUNS } from './schema-backup.js'
import { CHANGE_REQUEST_APPLYING } from './schema-change-requests.js'
import { CONNECTION_BODY } from './schema-connections.js'
import { SECOND_OPINION_REVIEWS, TASK_SECOND_OPINION } from './schema-cost.js'
import { DELEGATE_SPEND } from './schema-delegate-spend.js'
import { DESK_CARD_ANSWERS, DESK_CARDS, DESK_SUBMISSIONS, TASK_DESKS } from './schema-desk.js'
import { DISK_FLOOR, DISK_WATCH, ROOM_WAIT_RESOURCE } from './schema-disk.js'
import {
  DREAM_CLONE_SWEEP,
  DREAM_MEMORY_MEASURES,
  DREAM_NIGHTS,
  DREAM_NOTE_FILTER,
  DREAM_PROMPT_VERSION,
  DREAM_PROPOSALS,
  DREAM_RUNS,
  DREAM_TIDIES,
  FRICTION_LEDGER,
} from './schema-dreams.js'
import {
  EA_ASK_WORD,
  EA_LANGUAGE,
  EA_INBOX_RELAYS,
  EA_PASS_TASKS_ON,
  EA_PROVIDER,
  SEARCH_EMBEDDER,
  EA_INDEX_REREAD,
} from './schema-ea.js'
import { EARLY_MIGRATIONS } from './schema-early.js'
import { MESSAGE_EVENTS } from './schema-events.js'
import { FOLDER_SETTINGS_WATCH } from './schema-folder-settings.js'
import { FOLDER_SIZES, ROOT_SIZES } from './schema-folder-sizes.js'
import { MODEL_ENDPOINTS } from './schema-model-endpoints.js'
import { MOD_UPDATES_WAIT } from './schema-mods-runtime.js'
import { MOD_DOCUMENTS, WEATHER_LOOKUPS_OFF } from './schema-mods.js'
import { NETWORK_HOSTS } from './schema-network-hosts.js'
import { NODE_CURSORS, NODE_PROMPTS, NODE_PROMPT_PACK_STAMP } from './schema-node.js'
import { NOTIFY_SCOPE, PUSH_DELIVERY } from './schema-notifications.js'
import { POLICY_SHADOW, STARTER_RULE_DECLINES } from './schema-policy.js'
import { PR_LIST_CACHE, TASK_PR_QUIET_UNTIL } from './schema-prs.js'
import { QUESTION_SERVER } from './schema-questions.js'
import { EGRESS_DAYS, SOCKET_DAYS } from './schema-reach.js'
import { SESSION_RESCRUB } from './schema-rescrub.js'
import { RESTART_CUTS, RESUME_QUEUE } from './schema-restart.js'
import { retireBuiltinRoles, ROLE_RUNTIME } from './schema-roles.js'
import { AGENT_ROOT_MOVES } from './schema-root-moves.js'
import { RUNTIME_WATCH } from './schema-runtimes.js'
import { MESSAGE_SEARCH_STATS } from './schema-search.js'
import {
  PERMISSION_REQUEST_CALL,
  PERMISSION_REQUEST_DESCRIPTION,
  PERMISSION_REQUEST_EDITED,
  PERMISSION_REQUEST_PRS,
  PERMISSION_REQUEST_CAUTION,
  PERMISSION_REQUEST_PLAIN,
  PERMISSION_REVIEW,
  PERMISSION_RULE_HITS,
  PERMISSION_TIMEOUT,
} from './schema-security.js'
import { TASK_WORKERS, workersLevelToSelf, workersSwitch } from './schema-seti-levels.js'
import { SHARED_TOOLS } from './schema-shared-tools.js'
import { PUBLIC_ADDRESSES, SHARE_FOLLOW, SHARE_LIVE, SHARE_RENDER } from './schema-shares.js'
import { SLACK_NAMES } from './schema-slack-names.js'
import { SOURCE_ITEM_BRANCHES, SOURCE_ITEMS } from './schema-sources.js'
import { SSH_HOST_PASSWORD } from './schema-ssh.js'
import {
  STALE_CLONES,
  STORAGE_NIGHTLY_CLEAN,
  STORAGE_SETTINGS,
  TASK_FILE_PINS,
  WORK_FOLDER_CLAIMS,
} from './schema-storage.js'
import {
  TASK_HOME_ACCESS,
  TASK_TURN_ENDED_AT,
  TASK_MODEL_FALLBACK,
  TASK_SETI_LEVEL_WORKERS,
  TASK_DIR_READ_ONLY,
  TASK_RUNTIME,
  CODEX_RULES_DECIDE_DEFAULT,
  CODEX_SETTINGS,
  GEMINI_SETTINGS,
  TASK_APPROVAL_CEILING,
  TASK_DELEGATED_BY,
  TASK_SESSION,
  TASK_DOCKER,
  TASK_FOLDER,
  TASK_HOST_NETWORK,
  TASK_MOVED_IN,
  TASK_ROOT,
  TASK_TURN_ORIGIN,
  TASK_UNSANDBOXED_PROXY,
  LIMIT_WAITS,
} from './schema-tasks.js'
import { TEAM_ACTIVE_HANDLE, TEAM_MEMBER_DEAFENED, TEAM_MESSAGE_CLIENT_ID } from './schema-team.js'
import {
  CHANNEL_THREAD_SERVICE,
  DROP_FOLLOW_DEFAULTS,
  FOLLOW_ADDRESSEES,
  FOLLOW_LIFETIMES,
  FOLLOW_ONCE,
  FOLLOW_OPEN_UNTIL,
  MAIL_READ_ERRORS,
  THREAD_FOLLOWS,
  THREAD_READERS,
} from './schema-threads.js'
import { ACCOUNT_READINGS, TOOL_USAGE } from './schema-usage.js'
import { CHANNEL_SENDER, CHANNEL_SUBSCRIPTION_DELIVERY, WEBHOOK_FILTERS } from './schema-webhooks.js'
import { WHATSAPP_NAMES } from './schema-whatsapp-names.js'

export const MIGRATIONS: readonly Migration[] = [
  ...EARLY_MIGRATIONS,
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
  { version: 214, name: 'task_folder', sql: TASK_FOLDER },
  { version: 215, name: 'search_embedder', sql: SEARCH_EMBEDDER },
  { version: 216, name: 'ea_index_reread', sql: EA_INDEX_REREAD },
  { version: 217, name: 'dream_note_filter', sql: DREAM_NOTE_FILTER },
  { version: 218, name: 'task_file_pins', sql: TASK_FILE_PINS },
  { version: 219, name: 'storage_nightly_clean', sql: STORAGE_NIGHTLY_CLEAN },
  { version: 220, name: 'friction_ledger', sql: FRICTION_LEDGER },
  { version: 221, name: 'stale_clones', sql: STALE_CLONES },
  { version: 222, name: 'task_moved_in', sql: TASK_MOVED_IN },
  { version: 223, name: 'ssh_host_password', sql: SSH_HOST_PASSWORD },
  { version: 224, name: 'follow_once', sql: FOLLOW_ONCE },
  { version: 225, name: 'task_desks', sql: TASK_DESKS },
  { version: 226, name: 'desk_cards', sql: DESK_CARDS },
  { version: 227, name: 'analytics', sql: ANALYTICS },
  { version: 228, name: 'runtime_watch', sql: RUNTIME_WATCH },
  { version: 229, name: 'desk_submissions', sql: DESK_SUBMISSIONS },
  { version: 230, name: 'network_hosts', sql: NETWORK_HOSTS },
  { version: 232, name: 'desk_card_answers', sql: DESK_CARD_ANSWERS },
  { version: 233, name: 'change_request_applying', sql: CHANGE_REQUEST_APPLYING },
  { version: 234, name: 'node_prompt_pack_stamp', sql: NODE_PROMPT_PACK_STAMP },
  {
    version: 235,
    name: 'profile_login',
    sql: `CREATE TABLE profile_login (
    profile_id TEXT NOT NULL REFERENCES credential_profile(id) ON DELETE CASCADE,
    runtime TEXT NOT NULL CHECK(runtime IN ('claude','codex')),
    login_id TEXT NOT NULL,
    PRIMARY KEY (profile_id,runtime)
  );`,
  },
  { version: 236, name: 'resume_queue', sql: RESUME_QUEUE },
  {
    version: 237,
    name: 'ssh_fresh_connection',
    sql: 'ALTER TABLE ssh_host ADD COLUMN fresh_connection BOOLEAN NOT NULL DEFAULT false',
  },
  {
    version: 240,
    name: 'delegate_spend',
    sql: DELEGATE_SPEND,
  },
  {
    version: 241,
    name: 'integration_management',
    sql: `CREATE TABLE integration_manual (
      name TEXT PRIMARY KEY,
      revision TEXT NOT NULL,
      changed_at TEXT NOT NULL
    )`,
  },
  {
    version: 243,
    name: 'integration_runtime',
    sql: `CREATE TABLE integration_runtime (
    name TEXT PRIMARY KEY, revision TEXT NOT NULL, provider TEXT NOT NULL CHECK(provider IN ('gmail','whatsapp'))
  )`,
  },
  {
    version: 244,
    name: 'worker_budgets',
    sql: `CREATE TABLE worker_budget_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1), usd NUMERIC(11,2) NOT NULL CHECK(usd > 0)
    );
    CREATE TABLE task_worker_budget (
      task_id TEXT PRIMARY KEY REFERENCES task(id) ON DELETE CASCADE,
      usd NUMERIC(11,2) NOT NULL CHECK(usd > 0)
    );`,
  },
]
