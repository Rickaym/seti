import type { McpServer } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { configHost, serverHostIn } from './mcp-server-host.js'

const remote = (name: string, target: string): Pick<McpServer, 'name' | 'transport'> => ({
  name,
  transport: { type: 'http', target },
})

describe('serverHostIn', () => {
  const folders = new Map([
    ['/home/me', [remote('notes', 'https://notes.example.com/mcp')]],
    ['/home/me/agents/a1/work', [remote('notes', 'https://elsewhere.example.net/mcp')]],
  ])
  const probed = { cached: (cwd: string) => ({ servers: folders.get(cwd) ?? [] }) }

  it("names the host from the folder the error belongs to, never another folder's same-named server", () => {
    expect(serverHostIn('/home/me', 'notes', probed)).toBe('https://notes.example.com')
    expect(serverHostIn('/home/me/agents/a1/work', 'notes', probed)).toBe('https://elsewhere.example.net')
  })

  it('returns null where the folder has no such server, or it runs a command', () => {
    expect(serverHostIn('/home/me/other', 'notes', probed)).toBeNull()
    const local = {
      cached: () => ({ servers: [{ name: 'notes', transport: { type: 'stdio' as const, target: 'node' } }] }),
    }
    expect(serverHostIn('/home/me', 'notes', local)).toBeNull()
  })
})

describe('configHost', () => {
  it("reads the scheme and host of a config entry's URL", () => {
    expect(configHost({ type: 'http', url: 'https://user:pw@mcp.example.com/s/key/mcp' })).toBe(
      'https://mcp.example.com',
    )
    expect(configHost({ command: 'node' })).toBeNull()
    expect(configHost(undefined)).toBeNull()
  })
})
