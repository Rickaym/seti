import { tasks } from './db.js'
import { taskMcpServers } from './mcp-selection.js'
import { slackClientStates } from './mcp-slack-client.js'
import { loadsUserServers } from './runtimes/capabilities.js'

export const SLACK_CLIENT_NOTE =
  "Your Slack MCP server's conversations_add_message takes the message in its text argument. It " +
  'posts text/markdown, its default, as Slack blocks that drop single line breaks, so lines ' +
  'one break apart run together. Send a message with line breaks as content_type text/plain, ' +
  'or in Markdown put a blank line between paragraphs and "- " before list lines.'

/** Tells an agent with the server the user marked as their Slack where a message goes and how. */
export async function slackClientContext(taskId: string): Promise<string | null> {
  const task = await tasks.get(taskId)
  if (task === undefined || !loadsUserServers(task.runtime)) {
    return null
  }
  const marked = new Set((await slackClientStates()).filter((s) => s.state === 'on').map((s) => s.name))
  if (marked.size === 0) {
    return null
  }
  const servers = await taskMcpServers(taskId, false)
  return servers.some((server) => server.enabled && marked.has(server.name)) ? SLACK_CLIENT_NOTE : null
}
