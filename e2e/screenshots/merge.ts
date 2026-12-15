import { plainAsk, type PermissionRequest } from '@seti/shared'
import { AGENTS } from '../../server/src/demo/content/cast.js'
import { Transcript } from '../../server/src/demo/content/transcript.js'
import { EVENT_COLUMNS, storedColumns } from '../../server/src/events/columns.js'
import type { SeedDb } from '../tests/support/db.js'
import { NOW } from './clock.js'

const COMMAND = 'gh pr merge 61 -R acme/docs --squash'

/** The docs agent asks to merge its guide's PR, which Seti words plainly with the PR's state. */
export const GUIDE_MERGE: PermissionRequest = {
  id: 'perm-guide-1',
  task_id: AGENTS.guide,
  tool_name: 'Bash',
  call_id: null,
  kind: 'tool',
  summary: COMMAND,
  description: null,
  input: JSON.stringify({ command: COMMAND }, null, 2),
  reason: 'No rule allows gh pr merge',
  caution: null,
  suggestions: ['Bash(gh pr merge:*)'],
  narrow: null,
  editable: false,
  prs: [
    {
      url: 'https://github.com/acme/docs/pull/61',
      repo: 'acme/docs',
      number: 61,
      title: 'docs: migration guide for API v2',
      ci: 'success',
      state: 'open',
    },
  ],
  plain: {
    actions: [{ text: 'Merge acme/docs#61 by squash', title: 'docs: migration guide for API v2', quoted: false }],
    note: 'CI passing, approved',
    warn: false,
    quick: true,
    message: null,
    sends: false,
    edit: null,
    email: null,
    others: 0,
    steps: null,
    accounted: true,
  },
  state: 'pending',
  message: null,
  edited: [],
  created_at: new Date(NOW - 2 * 60_000).toISOString(),
  decided_at: null,
  timeout_at: null,
  timed_out: false,
}

/** The line the agent list shows under the docs agent while the merge waits. */
const GUIDE_BLOCKED = GUIDE_MERGE.plain === null ? '' : `Asks to ${plainAsk(GUIDE_MERGE.plain)}`

/** The docs agent's second turn: it opens the guide's PR and waits on you to merge it. */
const SECOND_TURN = new Transcript('guide-merge')
  .prompt('Open a PR for the guide and merge it once CI passes and the docs team approves.')
  .bash(
    'gh pr create -R acme/docs --title "docs: migration guide for API v2" --fill',
    'https://github.com/acme/docs/pull/61',
    'Open the PR',
  )
  .bash('gh pr checks 61 -R acme/docs --watch', 'build  pass  41s\nlinks  pass  12s', 'Wait for CI')
  .say('CI passes and the docs team approved PR 61. Merging it now.')
  .tool('Bash', { command: COMMAND }, null)

/** Adds the docs agent's second turn after its first, and marks it waiting on the merge. */
export async function seedGuideMerge(db: SeedDb): Promise<void> {
  const minutes = [12, 11, 10, 9, 4, 3, 2]
  for (const [n, [kind, payload]] of SECOND_TURN.rows.entries()) {
    const json = JSON.stringify(payload)
    const columns = storedColumns(kind, json, null)
    await db.run(
      `INSERT INTO task_message (task_id, kind, payload, outward, created_at, ${EVENT_COLUMNS.join(', ')})
       VALUES (?, ?, ?, '[]', ?, ${EVENT_COLUMNS.map(() => '?').join(', ')})`,
      AGENTS.guide,
      kind,
      json,
      new Date(NOW - (minutes[n] ?? 2) * 60_000).toISOString(),
      ...EVENT_COLUMNS.map((column) => {
        const value = columns[column]
        return typeof value === 'boolean' ? String(value) : (value ?? null)
      }),
    )
  }
  await db.run(
    `UPDATE task SET status = 'running', blocked = ?, updated_at = ? WHERE id = ?`,
    GUIDE_BLOCKED,
    new Date(NOW - 2 * 60_000).toISOString(),
    AGENTS.guide,
  )
}
