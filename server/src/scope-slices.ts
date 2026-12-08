const agentSlices = new Map<string, string>()

/** What a scope adds to its caps: more properties, and the slice its agent's scopes share. */
export interface ScopeExtras {
  extra?: readonly string[]
  slice?: string | undefined
}

/**
 * Puts every scope of the agent started from now on into `slice`, which holds the agent's caps
 * for all of them together, as while its container engine runs; null puts them back.
 */
export function setAgentSlice(taskId: string, slice: string | null): void {
  if (slice === null) {
    agentSlices.delete(taskId)
  } else {
    agentSlices.set(taskId, slice)
  }
}

/** The extras of a scope the agent starts now. */
export const scopeExtras = (plan: { taskId: string; extra?: readonly string[] }): ScopeExtras => ({
  extra: plan.extra ?? [],
  slice: agentSlices.get(plan.taskId),
})
