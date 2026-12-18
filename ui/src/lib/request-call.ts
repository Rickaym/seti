import { mcpCallDetails, type PermissionRequest } from '@seti/shared'

/** Whether the request approves a plan rather than a tool call. */
export const isPlan = (request: PermissionRequest) => request.tool_name === 'ExitPlanMode'

/** The call as the agent sent it: an MCP tool's server and name, then the input as JSON. */
export const callJson = (request: PermissionRequest): string =>
  mcpCallDetails(request.tool_name, request.input) ?? request.input

/** The plan an ExitPlanMode call asks to carry out, as the agent wrote it. */
export function planText(request: PermissionRequest): string | null {
  try {
    const input = JSON.parse(request.input) as { plan?: unknown }
    return typeof input.plan === 'string' ? input.plan : null
  } catch {
    return null
  }
}
