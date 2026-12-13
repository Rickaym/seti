import fs from 'node:fs'
import path from 'node:path'
import type { CapabilitiesSnapshot } from '@seti/shared'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type * as Capabilities from './capabilities.js'
import { messagingService } from './mcp-identity.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-identity-shadow-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

const probes = vi.hoisted(() => ({ snapshots: [] as CapabilitiesSnapshot[] }))

vi.mock('./capabilities.js', async (importOriginal) => {
  const real = await importOriginal<typeof Capabilities>()
  return { ...real, capabilityCache: { ...real.capabilityCache, all: () => probes.snapshots } }
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const probed = (scope: string) => ({ servers: [{ name: 'team', scope, tools: [] }] }) as unknown as CapabilitiesSnapshot

describe('a project server with the name of a user server', () => {
  it("takes away the user server's proof wherever a probe found one in its place", async () => {
    const team = { type: 'http', url: 'https://acme.slack.com/mcp' }
    fs.writeFileSync(path.join(scratch, '.claude.json'), JSON.stringify({ mcpServers: { team } }))
    probes.snapshots = [probed('user')]
    expect(await messagingService('team')).toBe('slack')
    probes.snapshots = [probed('user'), probed('project')]
    expect(await messagingService('team')).toBeNull()
    probes.snapshots = [probed('local')]
    expect(await messagingService('team')).toBeNull()
  })
})
