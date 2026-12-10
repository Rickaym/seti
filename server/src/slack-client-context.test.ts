import type { McpSlackClient } from '@seti/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { tasks } from './db.js'
import { SLACK_CLIENT_NOTE, slackClientContext } from './slack-client-context.js'

const state = vi.hoisted(() => ({
  clients: [] as McpSlackClient[],
  servers: [] as { name: string; enabled: boolean }[],
}))

vi.mock('./mcp-slack-client.js', () => ({ slackClientStates: async () => Promise.resolve(state.clients) }))
vi.mock('./mcp-selection.js', () => ({ taskMcpServers: async () => Promise.resolve(state.servers) }))

const TASK = 'slack-client-context-task'
await tasks.insert({ id: TASK, title: TASK, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })

beforeEach(() => {
  state.clients = [{ name: 'slack-user', state: 'on' }]
  state.servers = [{ name: 'slack-user', enabled: true }]
})

describe('slackClientContext', () => {
  it('tells an agent with the marked Slack server the message argument and how Markdown joins lines', async () => {
    expect(await slackClientContext(TASK)).toBe(SLACK_CLIENT_NOTE)
    expect(SLACK_CLIENT_NOTE).toContain('message in its text argument')
    expect(SLACK_CLIENT_NOTE).toContain('text/plain')
  })

  it('says nothing when the server is off for the agent, unmarked, or its mark is stale', async () => {
    state.servers = [{ name: 'slack-user', enabled: false }]
    expect(await slackClientContext(TASK)).toBeNull()
    state.servers = [{ name: 'slack-user', enabled: true }]
    state.clients = [{ name: 'slack-user', state: 'changed' }]
    expect(await slackClientContext(TASK)).toBeNull()
    state.clients = []
    expect(await slackClientContext(TASK)).toBeNull()
  })

  it('says nothing for a task Seti does not have', async () => {
    expect(await slackClientContext('no-such-task')).toBeNull()
  })
})
