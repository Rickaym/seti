import type { IntegrationDependencies, IntegrationServerDependencies, IntegrationStatus } from '@seti/shared'
import { sql } from './db.js'
import { modStates } from './store/mods.js'
import { serverRule } from './tool-servers.js'

type Status = Pick<IntegrationStatus, 'provider' | 'servers' | 'host_required' | 'replies'>
type Server = Omit<IntegrationServerDependencies, 'blockers'>
type Follows = Pick<IntegrationDependencies, 'active_follows' | 'archived_follows'>

const inbound: Record<Status['provider'], string> = {
  gmail: 'Keep the host Gmail sign-in until the replacement reader can read followed threads in the same mailbox.',
  slack: 'Keep the Slack Events webhook until replies arrive from the same workspace through the replacement.',
  whatsapp: 'Keep the paired WhatsApp bridge and webhook until the replacement delivers replies for watched chats.',
}

function blockers(row: Server): string[] {
  const reasons: string[] = []
  if (row.pending > 0) {
    reasons.push('Resolve pending requests and questions before disconnecting this server.')
  }
  if (row.agents > 0) {
    reasons.push('Verify replacement tools for agents with configured access.')
  }
  reasons.push(
    row.default_enabled
      ? 'Review default access for new agents before switching tools.'
      : 'Keep this integration off by default for new agents.',
  )
  if (row.agent_overrides + row.archived_overrides + row.credentials > 0) {
    reasons.push('Transfer explicit agent and credential choices, including denials.')
  }
  if (row.permissions > 0) {
    reasons.push('Review permission rules that name the old tools.')
  }
  if (row.host_grant || row.marked) {
    reasons.push('Review the pinned server identity and its host access before removal.')
  }
  return reasons
}

/** Host and plugin servers default on. Count potential consumers, never infer actual tool usage. */
async function inventory(names: string[]): Promise<Server[]> {
  if (names.length === 0) {
    return []
  }
  const rules = names.map(serverRule)
  return sql<Server[]>`
    WITH servers AS (
      SELECT s.name, s.prefix, d.enabled AS default_override, COALESCE(d.enabled,true) AS default_enabled
      FROM unnest(${names}::text[], ${rules}::text[]) AS s(name,prefix)
      LEFT JOIN mcp_server_default d ON d.name=s.name
    )
    SELECT s.name,s.default_override,s.default_enabled, counts.*,
      (SELECT count(*)::int FROM credential_access WHERE kind='mcp' AND item=s.name) AS credentials,
      EXISTS(SELECT 1 FROM mcp_host_server WHERE name=s.name) AS host_grant,
      (EXISTS(SELECT 1 FROM mcp_mark WHERE name=s.name) OR
       EXISTS(SELECT 1 FROM mcp_mod_mark WHERE name=s.name)) AS marked,
      (SELECT count(*)::int FROM permission_rule WHERE rule=s.prefix OR starts_with(rule,s.prefix || '__')) AS permissions,
      (SELECT count(*)::int FROM permission_request WHERE state='pending' AND starts_with(tool_name,s.prefix || '__')) +
      (SELECT count(*)::int FROM question WHERE status='open' AND server IN (s.name,substr(s.prefix,6))) AS pending
    FROM servers s
    CROSS JOIN LATERAL (
      SELECT
        count(*) FILTER(WHERE t.archived_at IS NULL AND COALESCE(a.enabled,c.enabled,s.default_enabled))::int AS agents,
        count(a.task_id) FILTER(WHERE t.archived_at IS NULL)::int AS agent_overrides,
        count(a.task_id) FILTER(WHERE t.archived_at IS NOT NULL)::int AS archived_overrides
      FROM task t
      LEFT JOIN task_mcp_server a ON a.task_id=t.id AND a.name=s.name
      LEFT JOIN credential_access c ON c.profile_id=t.profile_id AND c.kind='mcp' AND c.item=s.name
    ) counts
    ORDER BY s.name`
}

/** Read-only migration review for known host servers. Empty results never authorize retirement. */
export async function integrationDependencies(status: Status): Promise<IntegrationDependencies> {
  const { provider } = status
  const names = [...new Set([...status.servers, ...status.host_required])]
  const [rows, [follows]] = await Promise.all([
    inventory(names),
    sql<Follows[]>`SELECT
      count(*) FILTER (WHERE t.archived_at IS NULL)::int AS active_follows,
      count(*) FILTER (WHERE t.archived_at IS NOT NULL)::int AS archived_follows
      FROM thread_follow f JOIN task t ON t.id=f.task_id
      WHERE f.service=${provider} AND f.stopped_at IS NULL`,
  ])
  const { active_follows, archived_follows } = follows ?? { active_follows: 0, archived_follows: 0 }
  const reasons: string[] = []
  if (status.replies || active_follows + archived_follows > 0) {
    reasons.push(inbound[provider])
  }
  if (provider === 'gmail' && (await modStates.all()).get('gmail-attachments') === true) {
    reasons.push(
      'Gmail attachments require the original server name, its saved sign-in and explicit agent or credential access.',
    )
  }
  if (names.length > 1) {
    reasons.push('Match each account separately. Follows do not identify an MCP server.')
  }
  return {
    provider,
    active_follows,
    archived_follows,
    blockers: reasons,
    servers: rows.map((row) => ({ ...row, blockers: blockers(row) })),
  }
}
