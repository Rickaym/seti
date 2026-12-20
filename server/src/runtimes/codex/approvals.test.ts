import { describe, expect, it } from 'vitest'
import { askedOf } from './approvals.js'

const none = () => undefined

describe("Codex's MCP elicitation requests", () => {
  it("hands a server's own question to Seti and replies with its content or a decline", () => {
    const params = {
      threadId: 't',
      turnId: null,
      serverName: 'mail',
      mode: 'form',
      _meta: null,
      message: 'Send this email?',
      requestedSchema: { type: 'object', properties: {} },
    }
    const asked = askedOf('mcpServer/elicitation/request', params, none)
    expect(asked?.call.elicit).toEqual({
      server: 'mail',
      message: 'Send this email?',
      mode: 'form',
      schema: { type: 'object', properties: {} },
    })
    expect(asked?.call.mcp).toBeUndefined()
    expect(asked?.reply({ allow: true, input: { ok: true } })).toEqual({
      action: 'accept',
      content: { ok: true },
      _meta: null,
    })
    expect(asked?.reply({ allow: false, message: 'declined' })).toEqual({
      action: 'decline',
      content: null,
      _meta: null,
    })
  })

  it("still reads Codex's own approval of a tool call as that call", () => {
    const params = {
      serverName: 'mail',
      _meta: { codex_approval_kind: 'mcp_tool_call', tool_name: 'send', tool_params: { to: 'a' } },
    }
    expect(askedOf('mcpServer/elicitation/request', params, none)?.call).toMatchObject({
      kind: 'mcp',
      name: 'mcp__mail__send',
    })
  })
})

it('declines an edited native command rather than executing the original arguments', () => {
  const request = askedOf('item/commandExecution/requestApproval', { itemId: 'i', command: 'pnpm test' }, none)
  expect(request?.reply({ allow: true })).toEqual({ decision: 'accept' })
  expect(request?.reply({ allow: true, input: { command: 'pnpm check' } })).toEqual({ decision: 'decline' })
})
