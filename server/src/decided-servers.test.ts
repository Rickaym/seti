import type { ToolCall } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { decideByAsking } from './codex-host.js'
import { decidedCall, decidedServers, decidedTool } from './decided-servers.js'

const mcp = (server: string, tool: string): ToolCall => ({
  callId: 'call-1',
  kind: 'mcp',
  name: `mcp__${server}__${tool}`,
  input: {},
  mcp: { server, tool },
})

describe('servers the control plane decides itself', () => {
  const decided = decidedServers([
    { name: 'whatsapp', tools: [], decided: true },
    { name: 'seti', tools: [] },
  ])

  it('are the listed servers marked decided, matched by the names runtimes give their tools', () => {
    expect([...decided]).toEqual(['whatsapp'])
    expect(decidedTool(decided, 'mcp__whatsapp__send_message')).toBe(true)
    expect(decidedTool(decided, 'mcp__seti__list_agents')).toBe(false)
    expect(decidedTool(decided, 'mcp__whatsapp_other__x')).toBe(false)
    expect(decidedCall(decided, mcp('whatsapp', 'send_message'))).toBe(true)
    expect(decidedCall(decided, mcp('seti', 'list_agents'))).toBe(false)
  })

  it("pass a Codex or Gemini agent's ask without a second question to the control plane", async () => {
    const decide = decideByAsking('no-such-agent', new AbortController().signal, decided)
    expect(await decide(mcp('whatsapp', 'send_message'), new AbortController().signal)).toEqual({ allow: true })
  })
})
