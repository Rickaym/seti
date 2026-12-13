import type { ModDefinition, ServerModApi } from '@seti/mod-api'
import { diffCapabilities, modManifest, needsConsent, type ModManifestInput } from '@seti/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { modMessagingAdapters } from '../messaging/mod-adapters.js'
import { messagingAdapter } from '../messaging/registry.js'
import { modLogs } from '../store/mod-logic.js'
import { ModHost } from './host.js'

const RELAY = {
  id: 'relay',
  label: 'Relay',
  proof: { kind: 'remote' as const, hosts: ['relay.example.com'] },
  tools: { send: ['post'], read: [], thread: [], manage: [] },
}

const manifest = (extra: Partial<ModManifestInput> = {}): ModManifestInput => ({
  id: 'probe',
  name: 'Probe',
  version: '1.0.0',
  seti: '^1.43',
  description: 'A mod the tests build',
  capabilities: [{ name: 'messaging.adapter', hosts: ['relay.example.com'] }],
  contributes: { messagingAdapters: [RELAY] },
  ...extra,
})

const hosts: ModHost[] = []

afterEach(() => {
  for (const host of hosts.splice(0)) {
    host.stopAll()
  }
})

async function run(definition: ModDefinition): Promise<ModHost> {
  const host = new ModHost([{ definition, tier: 'bundled' }])
  hosts.push(host)
  await host.setEnabled('probe', true)
  return host
}

const reads = async (api: ServerModApi, id = 'relay'): Promise<void> => {
  await api.registerMessagingAdapter(id, {
    read: async ({ input }) => Promise.resolve({ recipient: String(input.room), message: String(input.text) }),
  })
}

describe("a bundled mod's messaging adapter", () => {
  it('reads sends through its server half while it runs, and goes when it is turned off', async () => {
    const host = await run({ manifest: manifest(), server: async (api) => reads(api) })
    const adapter = messagingAdapter('mod:probe.relay')
    expect(adapter).toMatchObject({ sortedBy: 'mod', proof: { kind: 'remote', hosts: ['relay.example.com'] } })
    const plain = await adapter?.words({ taskId: 't', tool: 'mcp__relay__post', input: { room: 'r-1', text: 'hi' } })
    expect(plain).toMatchObject({ sends: true, quick: false, message: 'hi' })
    await host.setEnabled('probe', false)
    expect(modMessagingAdapters.has('mod:probe.relay')).toBe(false)
    expect(messagingAdapter('mod:probe.relay')).toBeNull()
  })

  it("is refused over Slack's host, with the reason in its log, and the rest of the mod runs", async () => {
    const slack = { ...RELAY, proof: { kind: 'remote' as const, hosts: ['team.slack.com'] } }
    const capabilities = [{ name: 'messaging.adapter' as const, hosts: ['team.slack.com'] }]
    const host = await run({
      manifest: manifest({ capabilities, contributes: { messagingAdapters: [slack] } }),
      server: async (api) => reads(api),
    })
    expect(host.get('probe')?.disposers).not.toBeNull()
    expect(modMessagingAdapters.has('mod:probe.relay')).toBe(false)
    const [line] = await modLogs.newest('probe', 1)
    expect(line?.line).toBe(
      "Seti did not register the messaging adapter Relay: team.slack.com is Slack's, which Seti's own Slack adapter reads",
    )
  })

  it('cannot register an adapter its manifest does not declare', async () => {
    const host = new ModHost([
      { definition: { manifest: manifest(), server: async (api) => reads(api, 'other') }, tier: 'bundled' },
    ])
    hosts.push(host)
    await expect(host.setEnabled('probe', true)).rejects.toThrow(
      'probe registers the messaging adapter other, which its manifest does not declare',
    )
    expect(modMessagingAdapters.list()).toEqual([])
  })
})

describe('messaging adapters at consent', () => {
  const plain = modManifest.parse(manifest({ capabilities: [], contributes: {} }))
  const reading = modManifest.parse(manifest())

  it('waits for consent when an update first asks to read sends', () => {
    const diff = diffCapabilities(plain, reading)
    expect(diff.added.map((entry) => entry.key)).toEqual(['messaging.adapter'])
    expect(diff.widened.map((entry) => entry.key)).toEqual(['messagingAdapters'])
    expect(needsConsent(diff)).toBe(true)
  })

  it('waits for consent on a new host or a changed adapter, and not on the same one', () => {
    const wider = modManifest.parse(
      manifest({
        capabilities: [{ name: 'messaging.adapter', hosts: ['relay.example.com', 'chat.example.com'] }],
        contributes: { messagingAdapters: [{ ...RELAY, tools: { ...RELAY.tools, read: ['post'] } }] },
      }),
    )
    const diff = diffCapabilities(reading, wider)
    expect(diff.widened.map((entry) => entry.text)).toEqual([
      'Describes the sends of MCP servers at chat.example.com, and of any server you choose for it, on their ' +
        'requests. Every send still waits for you.',
      'Describes the sends of a new or changed messaging service',
    ])
    expect(needsConsent(diffCapabilities(reading, modManifest.parse(manifest({ version: '1.0.1' }))))).toBe(false)
  })
})
