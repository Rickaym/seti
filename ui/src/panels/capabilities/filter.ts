import type { IntegrationStatus, CommandGroup, CommandInfo, McpServer, McpTool } from '@seti/shared'

export const normalize = (query: string) => query.trim().toLowerCase()

export const matches = (query: string, ...texts: string[]) =>
  query === '' || texts.some((text) => text.toLowerCase().includes(query))

export interface ServerView {
  server: McpServer
  tools: McpTool[]
  toolHit: boolean
}

/** A server shows all its tools when its name matches, otherwise only the matching tools. */
export function filterServers(servers: McpServer[], query: string): ServerView[] {
  return servers.flatMap((server): ServerView[] => {
    if (matches(query, server.name, server.transport?.target ?? '')) {
      return [{ server, tools: server.tools, toolHit: false }]
    }
    const tools = server.tools.filter((tool) => matches(query, tool.name, tool.description))
    return tools.length > 0 ? [{ server, tools, toolHit: true }] : []
  })
}

export const filterCommands = (commands: CommandInfo[], query: string) =>
  commands.filter((command) => matches(query, command.name, command.description, ...command.aliases))

export const filterGroups = (groups: CommandGroup[], query: string): CommandGroup[] =>
  groups
    .map((group) => ({ prefix: group.prefix, commands: filterCommands(group.commands, query) }))
    .filter((group) => group.commands.length > 0)

/** Only move the exact user or plugin entry. A project with the same name stays editable. */
export function manualServers(views: ServerView[], status: IntegrationStatus[]) {
  const drivers = status.flatMap((row) => row.drivers ?? []).filter((driver) => driver.managed)
  return views.filter(({ server }) => {
    if (server.scope === 'local' || server.scope === 'project') {
      return true
    }
    return !drivers.some(
      (driver) =>
        driver.name === server.name &&
        (driver.source === 'plugin'
          ? server.source === 'plugin' ||
            (server.scope === 'dynamic' && server.name.startsWith('plugin:') && server.source === null)
          : server.scope === 'user' && server.source !== 'plugin'),
    )
  })
}
