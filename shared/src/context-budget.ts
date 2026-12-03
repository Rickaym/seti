/** Who decides a part of an agent's request: Seti, the agent's runtime, or the user. */
type ContextOwner = 'seti' | 'runtime' | 'user'

/** One part of the request an agent's model gets before its first word, in estimated tokens. */
export interface ContextPart {
  owner: ContextOwner
  label: string
  tokens: number
}

/**
 * What an agent sends its model before the first word, largest part first, as
 * `GET /api/tasks/:id/context` answers; token counts are estimates from text length.
 */
export interface ContextBudget {
  /** The window the user gave the agent's model, in tokens; null when Seti does not know it. */
  window: number | null
  parts: ContextPart[]
  /** A plain line when the user's own parts leave the model no room, else null. */
  note: string | null
}

/** A token count as people read it: 41k, or 800 under a thousand. */
export const tokensText = (tokens: number): string =>
  tokens < 1000 ? String(Math.round(tokens)) : `${String(Math.round(tokens / 1000))}k`

/** A model's window in tokens, from the thousands the user gave. */
export const windowTokens = (contextK: number): number => contextK * 1000

/** Below this declared window, the MCP servers on by default start off for the agent. */
const SMALL_WINDOW = 128_000

/** Whether a declared window is too small for the MCP servers on by default. */
export const smallWindow = (window: number | null): boolean => window !== null && window < SMALL_WINDOW
