import type { ToolCall } from '@seti/shared'
import type { RelayedServer } from './tool-relay.js'

/** Seti's verdict on one call: run it, with the user's edits if any, or refuse it with a reason. */
type RelayVerdict = { allow: true; input?: Record<string, unknown> } | { allow: false; message: string }

/** Seti's decision on one call, until the signal aborts because the call was cancelled. */
export type RelayDecide = (call: ToolCall, signal: AbortSignal) => Promise<RelayVerdict>

/** A tool server call as Seti decides it: the input is the arguments the relay received. */
const relayedCall = (server: string, tool: string, args: Record<string, unknown>, id: string): ToolCall => ({
  callId: id,
  kind: 'mcp',
  name: `mcp__${server}__${tool}`,
  input: args,
  mcp: { server, tool },
})

/** A tool result that refuses the call with Seti's reason, which the agent reads. */
export const refusal = (message: string) => ({ content: [{ type: 'text', text: message }], isError: true })

/**
 * The servers with Seti's decision taken in the relay, on the exact arguments each call runs
 * with, before the call reaches the server. For a runtime whose permission request shows only a
 * title, so the request alone could never be decided on what will run.
 */
export function gatedServers(
  servers: readonly RelayedServer[],
  decide: RelayDecide,
  prefix = 'relay',
): RelayedServer[] {
  let calls = 0
  return servers.map((server) => ({
    ...server,
    call: async (tool, args, signal) => {
      calls += 1
      const call = relayedCall(server.name, tool, args, `${prefix}-${String(calls)}`)
      const verdict = await decide(call, signal).catch((e: unknown) => ({
        allow: false as const,
        message: `Seti could not decide this call: ${e instanceof Error ? e.message : String(e)}`,
      }))
      if (signal.aborted) {
        return refusal('The call was cancelled before Seti decided it.')
      }
      return verdict.allow ? server.call(tool, verdict.input ?? args, signal) : refusal(verdict.message)
    },
  }))
}
