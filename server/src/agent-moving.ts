import os from 'node:os'
import path from 'node:path'
import { extraDirs, MOVING_DAYS, type AgentMoving, type Task, type TaskAccessView } from '@seti/shared'
import { agentPaths, writableBindOf } from './agent-paths.js'
import { taskAwsOutcome, taskGitHubOutcome } from './aws-access.js'
import { AGENTS_ROOT, CLAUDE_HOME, SETI_HOME } from './config.js'
import { serversLeftOut } from './mcp-access.js'
import type { PathPlaces } from './reach-evidence-paths.js'
import { agentEvidence } from './reach-evidence-scan.js'
import { movingItems } from './reach-moving.js'
import type { MountRules } from './sandbox-mount-rules.js'
import { allowedFor } from './store/change-requests.js'
import { egressDays } from './store/egress-days.js'
import { mountRulesFor } from './task-folders.js'

const DAY_MS = 24 * 60 * 60 * 1000

/** Where the scan sorts a path: the agent's own folders, Seti's data and what sandboxes mask. */
function placesOf(task: Task, rules: MountRules): PathPlaces {
  const paths = agentPaths(task)
  const rw = writableBindOf(task)
  const home = os.homedir()
  return {
    home,
    seti: [...new Set([SETI_HOME, path.join(home, '.seti'), AGENTS_ROOT, CLAUDE_HOME])],
    hidden: rules.hidden,
    own: [task.cwd, ...extraDirs(task), paths.files, paths.home, paths.tmp, ...(rw === null ? [] : [rw])],
    readOnly: task.read_dirs,
  }
}

/** The first day of the scan: 30 days back, or the agent's first day when it is younger. */
function scanSince(task: Task): string {
  const window = new Date(Date.now() - (MOVING_DAYS - 1) * DAY_MS).toISOString().slice(0, 10)
  const created = task.created_at.slice(0, 10)
  return created > window ? created : window
}

/**
 * What would change for an agent outside the sandbox if it ran in it, from its last 30 days of
 * tool calls and proxy counts and its settings. It runs in Seti's own process, reads only the
 * database and Seti's settings, and stores nothing.
 */
export async function agentMoving(task: Task, access: TaskAccessView): Promise<AgentMoving> {
  const since = scanSince(task)
  const inSandbox = { ...task, sandbox: true, unsandboxed_proxy: false }
  const rules = await mountRulesFor(task)
  const [evidence, github, aws, allowed, reached, leftOut] = await Promise.all([
    agentEvidence(task.id, placesOf(task, rules), since),
    taskGitHubOutcome(inSandbox),
    taskAwsOutcome(inSandbox),
    allowedFor(task.id),
    egressDays.forTask(task.id, since),
    serversLeftOut(task),
  ])
  const ssh = access.items.filter((item) => item.kind === 'ssh')
  const { tallies, complete } = evidence
  const items = movingItems({ task, tallies, github, aws, ssh, allowed, rules, reached, leftOut })
  return { days: MOVING_DAYS, since, complete, items }
}
