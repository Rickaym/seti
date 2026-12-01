import { openSeedDb } from './db.js'
import { unique } from './fixtures.js'

const DAY_MS = 24 * 60 * 60 * 1000

export interface SeededUsage {
  agent: string
  taskId: string
  server: string
  skill: string
  /** A tool counted only in another workspace, so only All workspaces shows it. */
  elsewhere: string
}

type Row = [kind: string, name: string, calls: number, errors: number, asks: number, daysAgo: number]

/**
 * Counts for one fresh agent as the roll-up keeps them: a busy Bash with few errors, a Read that
 * often fails, an MCP server whose sends ask, Seti's own tools, and a skill both ways.
 */
export async function seedUsage(): Promise<SeededUsage> {
  const seeded = {
    agent: unique('Usage agent'),
    taskId: unique('usage-task'),
    server: unique('chat-server'),
    skill: unique('report-skill'),
    elsewhere: unique('ElsewhereTool'),
  }
  const rows: Row[] = [
    ['builtin', 'Bash', 120, 3, 9, 0],
    ['builtin', 'Read', 10, 5, 0, 1],
    ['mcp', `${seeded.server}/send_message`, 40, 2, 12, 1],
    ['mcp', `${seeded.server}/read_thread`, 25, 0, 0, 2],
    ['seti', 'set_status', 30, 5, 0, 2],
    ['skill', seeded.skill, 4, 0, 0, 3],
    ['command', seeded.skill, 1, 0, 0, 3],
  ]
  const db = openSeedDb()
  try {
    const now = new Date().toISOString()
    await db.idleTask(seeded.taskId, seeded.agent, '/', now)
    for (const [kind, name, calls, errors, asks, daysAgo] of rows) {
      const day = new Date(Date.now() - daysAgo * DAY_MS).toISOString().slice(0, 10)
      await db.run(
        `INSERT INTO tool_usage (day, workspace_id, task_id, agent, runtime, model, kind, name, calls, errors, asks,
          asks_denied) VALUES (?, default_workspace_id(), ?, ?, 'claude', '', ?, ?, ?, ?, ?, ?)`,
        day,
        seeded.taskId,
        seeded.agent,
        kind,
        name,
        calls,
        errors,
        asks,
        Math.floor(asks / 3),
      )
      if (kind !== 'command') {
        await db.run(
          `INSERT INTO tool_usage_hour (day, workspace_id, task_id, hour, calls) VALUES (?, default_workspace_id(), ?, 9, ?)
            ON CONFLICT (day, workspace_id, task_id, hour) DO UPDATE SET calls = tool_usage_hour.calls + EXCLUDED.calls`,
          day,
          seeded.taskId,
          calls,
        )
      }
    }
    await db.run(
      `INSERT INTO tool_usage (day, workspace_id, task_id, agent, runtime, model, kind, name, calls)
        VALUES (?, 'elsewhere', ?, 'Elsewhere agent', 'claude', '', 'builtin', ?, 3)`,
      now.slice(0, 10),
      unique('elsewhere-task'),
      seeded.elsewhere,
    )
  } finally {
    await db.close()
  }
  return seeded
}
