import { editClaudeConfig } from './config-file.js'

/** The Slack plugin's server as Claude Code's config declares it. */
const SLACK_SERVER = 'plugin_slack_slack'

/** Declares the Slack server at mcp.slack.com, as the Slack plugin does. */
export function declareSlack(): void {
  editClaudeConfig((config) => ({
    ...config,
    mcpServers: {
      ...(config.mcpServers as Record<string, unknown>),
      [SLACK_SERVER]: { type: 'http', url: 'https://mcp.slack.com/mcp' },
    },
  }))
}
