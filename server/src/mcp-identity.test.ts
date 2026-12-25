import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CapabilitiesSnapshot, McpServer } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { enabledPluginServers, messagingService, withRecognised } from './mcp-identity.js'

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
  it('lists only enabled user plugins at setup before there is a probe', () => {
    const entry = { type: 'http', url: 'https://mcp.slack.com/mcp' }
    const home = pluginHome('slack', { slack: entry })
    const settings = path.join(home, 'settings.json')
    expect(enabledPluginServers(home)).toEqual([])
    fs.writeFileSync(settings, JSON.stringify({ enabledPlugins: { 'slack@market': true } }))
    expect(enabledPluginServers(home)).toEqual([['plugin:slack:slack', entry]])
    fs.writeFileSync(settings, JSON.stringify({ enabledPlugins: { 'slack@market': false } }))
    expect(enabledPluginServers(home)).toEqual([])
  })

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

  it("knows Google's Gmail server by its host", async () => {
    const home = pluginHome('mail', { gmail: { type: 'http', url: 'https://gmailmcp.googleapis.com/mcp/v1' } })
    expect(await messagingService('plugin_mail_gmail', home)).toBe('gmail')
  })

  it.each([
    ['a host that starts like it', 'https://gmailmcp.googleapis.com.mirror.example/mcp/v1'],
    ['another Google host', 'https://drivemcp.googleapis.com/mcp/v1'],
    ['a server named gmail elsewhere', 'https://gmail.example.com/mcp'],
    // eslint-disable-next-line sonarjs/no-clear-text-protocols -- the case proves plain http is refused
    ['plain http', 'http://gmailmcp.googleapis.com/mcp/v1'],
  ])('does not take %s for Gmail', async (_case, url) => {
    const home = pluginHome('mail', { gmail: { type: 'http', url } })
    expect(await messagingService('plugin_mail_gmail', home)).toBeNull()
  })

  it('says what each server of a probe is recognised as, null for the generic form', async () => {
    const home = pluginHome('slack', { slack: { type: 'http', url: 'https://mcp.slack.com/mcp' } })
    const server = (name: string) => ({ name }) as McpServer
    const snapshot = { servers: [server('plugin:slack:slack'), server('linear')] } as CapabilitiesSnapshot
    const { servers } = await withRecognised(snapshot, home)
    expect(servers.map(({ name, recognised_as }) => [name, recognised_as])).toEqual([
      ['plugin:slack:slack', 'slack'],
      ['linear', null],
    ])
  })
})
