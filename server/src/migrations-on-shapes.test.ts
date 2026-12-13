import fs from 'node:fs'
import path from 'node:path'
import { auditQuery, dbShapeSchema } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { sql, tasks } from './db.js'
import { MIGRATION_BUDGET_MS, runOnShape } from './migrations-on-shapes.js'
import { auditEvents } from './store/audit.js'
import { channelStore } from './store/channels.js'
import { connectionRows } from './store/connections.js'
import { profiles } from './store/credentials.js'
import { modInstalls } from './store/mod-packages.js'
import { permissionRules } from './store/permissions.js'
import { pollerStore } from './store/pollers.js'
import { reminderStore } from './store/reminders.js'
import { sharedTools } from './store/shared-tools.js'
import { shareRows } from './store/shares.js'
import { sshHostStore } from './store/ssh.js'
import { teamMembers } from './store/team.js'
import { workspaceRows } from './store/workspaces.js'

const SHAPES = path.resolve(import.meta.dirname, '../test/db-shapes')

/** Store readers that parse what they read; each must read the migrated rows without failing. */
const READERS: Record<string, () => Promise<unknown>> = {
  'tasks.listAll': tasks.listAll,
  'connectionRows.list': connectionRows.list,
  'profiles.list': profiles.list,
  'permissionRules.list': async () => permissionRules.list(null),
  'channelStore.list': channelStore.list,
  'pollerStore.list': pollerStore.list,
  'reminderStore.list': reminderStore.list,
  'modInstalls.all': modInstalls.all,
  'sharedTools.list': sharedTools.list,
  'shareRows.list': shareRows.list,
  'workspaceRows.list': workspaceRows.list,
  'teamMembers.list': teamMembers.list,
  'sshHostStore.list': sshHostStore.list,
  'auditEvents.page': async () => auditEvents.page(auditQuery.parse({})),
}

async function readerFailures(): Promise<string[]> {
  const failures: string[] = []
  for (const [name, read] of Object.entries(READERS)) {
    await read().catch((e: unknown) => failures.push(`${name}: ${e instanceof Error ? e.message : String(e)}`))
  }
  return failures
}

const files = fs
  .readdirSync(SHAPES)
  .filter((file) => file.endsWith('.json'))
  .sort((a, b) => a.localeCompare(b))

describe('migrations on databases of real shapes', () => {
  it('has shapes to run', () => {
    expect(files.length).toBeGreaterThan(0)
  })

  it.each(files)(
    '%s: every later migration succeeds in time, the chain verifies, the readers read',
    async (file) => {
      const shape = dbShapeSchema.parse(JSON.parse(fs.readFileSync(path.join(SHAPES, file), 'utf8')))
      await sql.unsafe('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
      const run = await runOnShape(sql, shape, { seed: file })
      const short = Object.entries(run.fill.tables).filter(([, table]) => table.rows < table.target)
      process.stdout.write(
        `${file}: migration ${String(shape.migration)}, filled at ${String(run.fill.fraction)} of full size; ` +
          `${String(short.length)} of ${String(Object.keys(run.fill.tables).length)} tables short of their rows\n`,
      )
      for (const timing of run.timings) {
        process.stdout.write(
          `  ${String(timing.version)} ${timing.name}: ${String(timing.ms)} ms, ${String(timing.scaled_ms)} ms at full size\n`,
        )
      }
      expect(run.slow, `over ${String(MIGRATION_BUDGET_MS)} ms at full size`).toEqual([])
      expect(run.chain.problem).toBeNull()
      expect(await readerFailures()).toEqual([])
    },
    1_800_000,
  )
})
