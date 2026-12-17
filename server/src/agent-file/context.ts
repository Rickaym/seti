import type { AgentFileRepo } from '@seti/shared'
import { tasks } from '../db.js'
import { agentMoves } from '../store/agent-moves.js'

function clone(repo: AgentFileRepo): string {
  const branch = repo.branch === null ? '' : ` on branch ${repo.branch}`
  return `github.com/${repo.slug}${branch} (it sat in a folder named "${repo.path}")`
}

/** Tells an agent loaded from an agent file that it moved, and what to clone into its new folder. */
export async function movedContext(taskId: string): Promise<string | null> {
  const moved = await agentMoves.get(taskId)
  const task = moved === null ? undefined : await tasks.get(taskId)
  if (moved === null || task === undefined) {
    return null
  }
  const head =
    `This agent moved here from another Seti install (version ${moved.seti_version}) with its conversation. ` +
    `Its working folder ${task.cwd} started empty here: no file from the old folder came along.`
  const repos =
    moved.repos.length === 0
      ? 'The old folder held no GitHub clone Seti could name; ask the user where the work lives if you need files.'
      : `Clone what you need before going on: ${moved.repos.map(clone).join('; ')}.`
  return `${head} ${repos}`
}
