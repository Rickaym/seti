import { DEFAULT_PROFILE_ID } from '@seti/shared'
import { expect, it } from 'vitest'
import { now, sql, tasks } from './db.js'
import { integrationDependencies } from './integration-dependencies.js'
import { credentialAccess } from './store/credential-access.js'
import { mcpHostServers, mcpMarks } from './store/mcp-host.js'
import { mcpDefaults, taskMcpChoices } from './store/mcp.js'
import { modStates } from './store/mods.js'
import { threadFollows } from './store/threads.js'

async function task(id: string, archived = false) {
  await tasks.insert({ id, title: 'private-title', repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  if (archived) {
    await sql`UPDATE task SET archived_at=${now()} WHERE id=${id}`
  }
  return id
}

it('counts agent overrides before credential choices and defaults, preserving denials and archived choices', async () => {
  const name = 'team'
  const first = await task('first')
  const second = await task('second')
  const archived = await task('archived', true)
  await mcpDefaults.set(name, false)
  await credentialAccess.set(DEFAULT_PROFILE_ID, 'mcp', name, true)
  await taskMcpChoices.set(first, { [name]: false })
  await taskMcpChoices.set(archived, { [name]: true })
  const status = { provider: 'slack' as const, servers: [name, name], host_required: [], replies: false }
  const [before] = (await integrationDependencies(status)).servers
  expect(before).toMatchObject({
    name,
    default_enabled: false,
    default_override: false,
    credentials: 1,
    agent_overrides: 1,
    archived_overrides: 1,
  })
  expect(before?.agents).toBeGreaterThanOrEqual(1)
  await credentialAccess.set(DEFAULT_PROFILE_ID, 'mcp', name, false)
  await taskMcpChoices.set(second, { [name]: true })
  const after = await integrationDependencies(status)
  expect(after.servers).toHaveLength(1)
  expect(after.servers[0]).toMatchObject({ agents: 1, credentials: 1, agent_overrides: 2 })
  expect(after.servers[0]?.blockers.join(' ')).toMatch(/denials/)
  expect((await taskMcpChoices.get(first))[name]).toBe(false)
  expect((await credentialAccess.of(DEFAULT_PROFILE_ID, 'mcp'))[name]).toBe(false)
  expect(await integrationDependencies(status)).toEqual(after)
})

it('counts exact tool prefixes, pinned identities and pending calls without leaking their contents', async () => {
  const id = await task('private-agent')
  const name = 'plugin:chat:chat'
  await mcpHostServers.set(name, 'private-pin')
  await mcpMarks.set({ name, service: 'slack-client', fingerprint: 'private-pin', tools: null, fields: {} })
  for (const rule of ['mcp__plugin_chat_chat', 'mcp__plugin_chat_chat__send', 'mcp__plugin_chat_chatter__send']) {
    await sql`INSERT INTO permission_rule(task_id,behavior,rule,created_at) VALUES(${id},'deny',${rule},${now()})`
  }
  await sql`INSERT INTO permission_request(id,task_id,tool_name,summary,input,created_at) VALUES
    ('request1',${id},'mcp__plugin_chat_chat__send','private-summary','private-input',${now()})`
  const result = await integrationDependencies({ provider: 'slack', servers: [name], host_required: [], replies: true })
  expect(result.servers[0]).toMatchObject({
    default_enabled: true,
    default_override: null,
    permissions: 2,
    pending: 1,
    host_grant: true,
    marked: true,
  })
  expect(result.blockers.join(' ')).toMatch(/Slack Events/)
  expect(JSON.stringify(result)).not.toContain('private-')
})

it('tracks follows by service, excluding stopped rows and keeping inbound dependencies without an MCP server', async () => {
  const agent = await task('reader')
  const archived = await task('old-reader', true)
  for (const [id, thread] of [
    [agent, 'open'],
    [agent, 'stopped'],
    [archived, 'archived'],
  ] as const) {
    await threadFollows.add(
      id,
      { service: 'gmail', space: '', container: thread, thread, since: now(), url: null, every: false },
      'kept',
      now(),
    )
  }
  await sql`UPDATE thread_follow SET stopped_at=${now()} WHERE thread='stopped'`
  const mail = await integrationDependencies({ provider: 'gmail', servers: [], host_required: [], replies: false })
  expect(mail).toMatchObject({ active_follows: 1, archived_follows: 1, servers: [] })
  expect(mail.blockers.join(' ')).toMatch(/Gmail sign-in/)
  const bridge = await integrationDependencies({
    provider: 'whatsapp',
    servers: ['one'],
    host_required: ['two', 'one'],
    replies: true,
  })
  expect(bridge.active_follows).toBe(0)
  expect(bridge.servers.map((row) => row.name)).toEqual(['one', 'two'])
  expect(bridge.blockers.join(' ')).toMatch(/paired WhatsApp/)
  expect(bridge.blockers.join(' ')).toMatch(/separately/)
})

it('keeps named Gmail sign-ins for attachment access independently of the reply reader', async () => {
  await modStates.set('gmail-attachments', true)
  const report = await integrationDependencies({
    provider: 'gmail',
    servers: ['mail'],
    host_required: [],
    replies: false,
  })
  expect(report.blockers.join(' ')).toMatch(/original server name/)
})
