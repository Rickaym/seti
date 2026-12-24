import type { NodeAnswer, NodeAsk } from '@seti/shared'
import { taskSsh } from './agent-access.js'
import { profileAws, taskAws } from './aws-access.js'
import { awsBroker } from './aws-credentials.js'
import { claudeCredential, connectorCredential } from './claude-credential.js'
import { assignedClaudeToken } from './claude-logins.js'
import { accountToken } from './codex-account.js'
import { taskConnections } from './connection-egress.js'
import { connectionToken } from './connection-values.js'
import { tasks } from './db.js'
import { agentToken, tokenOwner } from './github-token.js'
import { sshPlan } from './launch-plan.js'
import { bearerFor } from './mcp-bearers.js'
import type { McpLogin } from './mcp-oauth.js'
import { taskDeniedServers } from './mcp-selection.js'
import { mcpTokens } from './sandbox-mcp.js'
import { hostKeys } from './ssh-files.js'
import { masterLogins } from './ssh-passwords.js'
import { noteRefusal } from './ssh-refusals.js'
import { assignedLogin } from './store/profile-logins.js'
import { noteServedValues } from './task-secret-values.js'

async function taskOf(taskId: string) {
  const task = await tasks.get(taskId)
  if (task === undefined) {
    throw new Error(`No agent ${taskId}`)
  }
  return task
}

async function mcpToken(taskId: string, url: string): Promise<NodeAnswer<'secret.mint'>> {
  const denied = new Set(await taskDeniedServers(taskId))
  const allowed = (login: McpLogin) => !denied.has(login.name)
  const token = (await mcpTokens.tokenFor(new URL(url), allowed)) ?? (await bearerFor(taskId, new URL(url), denied))
  const expired = token === null ? mcpTokens.expiredFor(new URL(url), allowed) : null
  return expired === null ? { token } : { token, signin_expired: expired }
}

async function mint(
  taskId: string,
  ask: Exclude<NodeAsk<'secret.mint'>, { kind: 'mcp' | 'codex' }>,
): Promise<string | null> {
  switch (ask.kind) {
    case 'claude':
    case 'connector': {
      const profile = (await taskOf(taskId)).profile_id
      const id = await assignedLogin(profile, 'claude')
      if (id !== null) {
        return ask.login === `profile:${id}` ? assignedClaudeToken(id, ask.kind === 'connector') : null
      }
      if (ask.login?.startsWith('profile:') === true) {
        return null
      }
      return ask.kind === 'connector' ? connectorCredential() : ((await claudeCredential(ask.login))?.token ?? null)
    }
    case 'github': {
      const task = await taskOf(taskId)
      const named = ask.owner !== null
      return agentToken(task.profile_id, ask.owner ?? tokenOwner(task), { named, pick: ask.pick === true, taskId })
    }
  }
}

/** The connection's value while the agent's credential still carries it; read again each time. */
async function connectionValueOf(taskId: string, ask: NodeAsk<'connection.value'>): Promise<string | null> {
  const row = (await taskConnections(await taskOf(taskId))).find((each) => each.id === ask.connection)
  const value = row === undefined ? null : await connectionToken(row, ask.refused)
  return served(taskId, value, `${row?.name ?? 'connection'} token`)
}

const MINT_KINDS: Record<NodeAsk<'secret.mint'>['kind'], string> = {
  codex: 'ChatGPT token',
  claude: 'Claude token',
  github: 'GitHub token',
  connector: 'Claude connectors token',
  mcp: 'MCP token',
}

/** Notes a value handed to the agent's node, so output repeating it is scrubbed; then returns it. */
function served(taskId: string, value: string | null, kind: string): string | null {
  if (value !== null) {
    noteServedValues(taskId, [{ value, kind }])
  }
  return value
}

async function minted(taskId: string, ask: NodeAsk<'secret.mint'>): Promise<NodeAnswer<'secret.mint'>> {
  if (ask.kind === 'codex') {
    const login = await accountToken((await taskOf(taskId)).profile_id, ask.login)
    return login === null ? { token: null } : { token: login.access_token, accountId: login.account_id }
  }
  return ask.kind === 'mcp' ? mcpToken(taskId, ask.url) : { token: await mint(taskId, ask) }
}

function awsServed(taskId: string, answer: NodeAnswer<'aws.credentials'>): NodeAnswer<'aws.credentials'> {
  const creds = answer.credentials
  if (creds !== null) {
    noteServedValues(taskId, [
      { value: creds.AccessKeyId, kind: 'AWS access key' },
      { value: creds.SecretAccessKey, kind: 'AWS secret key' },
      { value: creds.Token, kind: 'AWS session token' },
    ])
  }
  return answer
}

/** What the control plane answers a node's egress proxy, ssh agent or ssh masters. */
export const secretAnswers = {
  'secret.mint': async (taskId: string, ask: NodeAsk<'secret.mint'>): Promise<NodeAnswer<'secret.mint'>> => {
    const answer = await minted(taskId, ask)
    served(taskId, answer.token, MINT_KINDS[ask.kind])
    return answer
  },
  'aws.credentials': async (taskId: string): Promise<NodeAnswer<'aws.credentials'>> =>
    awsServed(taskId, {
      credentials: await awsBroker.credentials(await profileAws((await taskOf(taskId)).profile_id)),
    }),
  'connection.value': async (
    taskId: string,
    ask: NodeAsk<'connection.value'>,
  ): Promise<NodeAnswer<'connection.value'>> => ({ value: await connectionValueOf(taskId, ask) }),
  'access.reach': async (taskId: string, ask: NodeAsk<'access.reach'>): Promise<NodeAnswer<'access.reach'>> => {
    const reach = await taskSsh(taskId)
    return {
      ...(ask.sshFiles === true ? { sshPlan: await sshPlan(reach) } : {}),
      sshHops: reach.firstHops,
      aws: await taskAws(taskId),
    }
  },
  'ssh.keys': async (taskId: string): Promise<NodeAnswer<'ssh.keys'>> => ({
    keys: await hostKeys((await taskSsh(taskId)).hosts),
  }),
  'ssh.passwords': async (taskId: string): Promise<NodeAnswer<'ssh.passwords'>> => ({
    passwords: await masterLogins((await taskSsh(taskId)).hosts),
  }),
  'ssh.refused': async (taskId: string, ask: NodeAsk<'ssh.refused'>): Promise<NodeAnswer<'ssh.refused'>> => {
    if ((await taskSsh(taskId)).hosts.some((host) => host.alias === ask.alias)) {
      await noteRefusal(ask.alias, ask.digest, ask.reason)
    }
    return {}
  },
}
