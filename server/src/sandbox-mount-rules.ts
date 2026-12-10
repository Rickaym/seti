import path from 'node:path'
import { withinFolder } from './path-within.js'
import type { SandboxLayout } from './sandbox-mounts.js'

/** Where agents' roots lie, and the folders in the task's own root that its sandbox may mount. */
export interface AgentsRule {
  root: string
  /** The task's own `rw/` and `files/`; none for a folder the user gives an agent. */
  own: readonly string[]
}

/** What decides whether a directory can be mounted read-write into a sandbox. */
export type MountRules = Pick<SandboxLayout, 'home' | 'setiHome' | 'worktreeRoot' | 'claudeHome' | 'hidden' | 'agents'>

/**
 * Why a directory in or above the agents root cannot be mounted, or null when the rule allows it.
 * A folder above it is covered over the agents root, which would also cover a rooted agent's own.
 */
function agentsProblem(dir: string, agents: AgentsRule): string | null {
  if (agents.own.length > 0 && withinFolder(agents.root, dir) && dir !== agents.root) {
    return `${dir} holds every agent's root`
  }
  if (!withinFolder(dir, agents.root)) {
    return null
  }
  return dir !== agents.root && agents.own.some((own) => withinFolder(dir, own))
    ? null
    : `${dir} is in an agent's root, where only the agent's own working and files folders open`
}

/** Why a directory cannot be mounted into a sandbox, or null when it can. */
export function mountProblem(dir: string, layout: MountRules): string | null {
  if (!path.isAbsolute(dir)) {
    return `${dir} is not an absolute path`
  }
  if (withinFolder(layout.home, dir)) {
    return `${dir} holds your home directory`
  }
  const agents = agentsProblem(dir, layout.agents)
  if (agents !== null) {
    return agents
  }
  const opens =
    withinFolder(dir, layout.agents.root) || (withinFolder(dir, layout.worktreeRoot) && dir !== layout.worktreeRoot)
  if (withinFolder(dir, layout.setiHome) && !opens) {
    return `${dir} is part of Seti's own data`
  }
  if (withinFolder(dir, layout.claudeHome) || layout.hidden.some((secret) => withinFolder(dir, secret))) {
    return `${dir} holds credentials`
  }
  return null
}
