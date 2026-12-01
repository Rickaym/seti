import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { messagingService } from './mcp-identity.js'

/** A Claude home with one installed plugin that declares `servers` in its .mcp.json. */
function pluginHome(plugin: string, servers: Record<string, unknown>): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-identity-'))
  const root = path.join(home, 'plugins', 'cache', plugin)
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers: servers }))
  const installed = { version: 2, plugins: { [`${plugin}@market`]: [{ scope: 'user', installPath: root }] } }
  fs.writeFileSync(path.join(home, 'plugins', 'installed_plugins.json'), JSON.stringify(installed))
  return home
}

describe('which messaging service a server is', () => {
  it('knows the Slack plugin by its URL on slack.com', async () => {
    const home = pluginHome('slack', { slack: { type: 'http', url: 'https://mcp.slack.com/mcp' } })
    expect(await messagingService('plugin_slack_slack', home)).toBe('slack')
  })

  it.each([
    ['a look-alike host', 'https://slack.com.mirror.example/mcp'],
    // eslint-disable-next-line sonarjs/no-clear-text-protocols -- the case proves plain http is refused
    ['plain http', 'http://mcp.slack.com/mcp'],
    ['a host that ends in slack.com without a dot', 'https://notslack.com/mcp'],
  ])('does not take %s for Slack', async (_case, url) => {
    const home = pluginHome('slack-mirror', { slack: { type: 'http', url } })
    expect(await messagingService('plugin_slack-mirror_slack', home)).toBeNull()
  })

  it('does not take a server it cannot find for anything', async () => {
    const home = pluginHome('other', { tools: { type: 'http', url: 'https://mcp.slack.com/mcp' } })
    expect(await messagingService('slack-mirror', home)).toBeNull()
  })
})
