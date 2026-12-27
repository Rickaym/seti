import type { FakeSettings } from './fake-mcp-servers.js'
import type { CanUseTool } from './fake-permission.js'
import { fire, type FakeHooks } from './fake-repeat.js'

interface Session {
  canUseTool?: CanUseTool
  hooks?: FakeHooks
  settings?: FakeSettings
}

/**
 * Seti's permission callback as Claude Code calls it: after the hooks of every tool, and for a
 * command an ask rule names exactly, with that rule in place of a reason of its own.
 */
export function askingAs({ canUseTool, hooks, settings }: Session): CanUseTool | undefined {
  if (canUseTool === undefined) {
    return undefined
  }
  const everyTool = { PreToolUse: (hooks?.PreToolUse ?? []).filter((hook) => hook.matcher === undefined) }
  return async (tool, input, { decisionReason, ...options }) => {
    const event = { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, permission_mode: 'default' }
    await fire(everyTool, event, options.toolUseID)
    const rule = `${tool}(${String(input.command)})`
    if (settings?.permissions?.ask?.includes(rule) === true) {
      const matchedAskRule = { source: 'flagSettings', toolName: tool, ruleContent: String(input.command) }
      return canUseTool(tool, input, { ...options, matchedAskRule })
    }
    return canUseTool(tool, input, { ...options, ...(decisionReason === undefined ? {} : { decisionReason }) })
  }
}
