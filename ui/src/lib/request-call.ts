import { mcpCallDetails, type PermissionRequest } from '@seti/shared'

/** Whether the request approves a plan rather than a tool call. */
export const isPlan = (request: PermissionRequest) => request.tool_name === 'ExitPlanMode'

/** The call as the agent sent it: an MCP tool's server and name, then the input as JSON. */
export const callJson = (request: PermissionRequest): string =>
  mcpCallDetails(request.tool_name, request.input) ?? request.input
