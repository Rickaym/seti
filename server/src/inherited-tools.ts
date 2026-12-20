import type { Task } from '@seti/shared'
import { tasks } from './db.js'
import { errorText } from './error-text.js'
import { mirroredAgents, sessionState } from './session-mirror.js'
import { toolsChanged, type ToolChange } from './tools-pending.js'

interface Scope {
  profile?: string
  agent?: string
}

type ReadTools = (task: Task) => Promise<ToolChange[]>

async function enabledTools(task: Task, readers: ReadTools[]) {
  const enabled = new Map<string, ToolChange>()
  for (const read of readers) {
    for (const tool of await read(task)) {
      enabled.set(`${tool.kind}:${tool.id}`, tool)
    }
  }
  return enabled
}

// A tool catalog error must not block a credential revocation or updates to other agents.
async function snapshot(task: Task, readers: ReadTools[]) {
  try {
    return await enabledTools(task, readers)
  } catch (error) {
    process.stderr.write(`Cannot compare tools for ${task.id}: ${errorText(error)}\n`)
    return null
  }
}

function toolChanges(prior: Map<string, ToolChange>, current: Map<string, ToolChange>) {
  const changes: ToolChange[] = []
  for (const [key, tool] of prior) {
    if (!current.has(key)) {
      changes.push({ ...tool, on: false })
    }
  }
  for (const [key, tool] of current) {
    if (!prior.has(key)) {
      changes.push(tool)
    }
  }
  return changes
}

/** Compare effective choices so a credential change leaves agent overrides alone. */
export async function watchToolChanges(scope: Scope, ...readers: ReadTools[]) {
  const before = new Map<string, Map<string, ToolChange>>()
  for (const id of scope.agent === undefined ? mirroredAgents() : [scope.agent]) {
    if (!sessionState(id).open) {
      continue
    }
    const task = await tasks.get(id)
    if (task !== undefined && (scope.profile === undefined || task.profile_id === scope.profile)) {
      const prior = await snapshot(task, readers)
      if (prior !== null) {
        before.set(id, prior)
      }
    }
  }
  return async () => {
    for (const [id, prior] of before) {
      const task = await tasks.get(id)
      if (task?.archived_at !== null || !sessionState(id).open) {
        continue
      }
      const current = await snapshot(task, readers)
      if (current === null) {
        continue
      }
      const changes = toolChanges(prior, current)
      if (changes.length > 0) {
        await toolsChanged(task, changes, 'Updated the tools this agent inherits')
      }
    }
  }
}
