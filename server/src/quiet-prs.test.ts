import { QUIET_PR_DISMISS_MS } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { sql, tasks } from './db.js'
import type { PrSnapshot } from './pr-events.js'
import { dismissQuietPr, quietLinksByTask, quietPrOf, type QuietAgent } from './quiet-prs.js'
import { auditEvents } from './store/audit.js'
import { prWatch, type QuietLink } from './store/pr-watch.js'

const NOW = Date.parse('2026-12-10T12:00:00.000Z')
const URL = 'https://github.com/acme/web/pull/7'
const days = (count: number) => new Date(NOW - count * 86_400_000).toISOString()

const RESTING: QuietAgent = { status: 'idle', archived_at: null, asking: false, blocked: null }

function link(snapshot: Partial<PrSnapshot> = {}, extra: Partial<QuietLink> = {}): QuietLink {
  return {
    task_id: 'agent',
    pr_url: URL,
    linked_at: days(10),
    quiet_until: null,
    turn_ended_at: days(5),
    snapshot: { state: 'open', conflicting: false, ci: null, review_ids: [], comment_ids: [], ...snapshot },
    ...extra,
  }
}

const failing = { oid: 'abc', state: 'failure' as const, failing: ['test'] }

describe('the forgotten PR rule', () => {
  it('marks an open PR with no activity and no turn for three days', () => {
    expect(quietPrOf(RESTING, [link({ active_at: days(4) })], NOW)).toEqual({
      url: URL,
      since: days(4),
      cause: 'quiet',
    })
    expect(quietPrOf(RESTING, [link({ active_at: days(2) })], NOW)).toBeNull()
  })

  it("counts the agent's last turn and the link time as activity", () => {
    expect(quietPrOf(RESTING, [link({ active_at: days(6) }, { turn_ended_at: days(1) })], NOW)).toBeNull()
    expect(quietPrOf(RESTING, [link({}, { linked_at: days(2), turn_ended_at: null })], NOW)).toBeNull()
    expect(quietPrOf(RESTING, [link({}, { linked_at: days(4), turn_ended_at: null })], NOW)?.since).toBe(days(4))
  })

  it('marks a failing check after one quiet day', () => {
    const quiet = quietPrOf(RESTING, [link({ ci: failing, active_at: days(1.5) }, { turn_ended_at: days(2) })], NOW)
    expect(quiet).toEqual({ url: URL, since: days(1.5), cause: 'checks' })
    expect(quietPrOf(RESTING, [link({ ci: failing, active_at: days(0.5) })], NOW)).toBeNull()
  })

  it('marks a review or comment the agent never answered after one quiet day', () => {
    const asked = link({ active_at: days(1.5), asked_at: days(1.5) }, { turn_ended_at: days(3) })
    expect(quietPrOf(RESTING, [asked], NOW)?.cause).toBe('review')
    const answered = link({ active_at: days(2), asked_at: days(2) }, { turn_ended_at: days(1.5) })
    expect(quietPrOf(RESTING, [answered], NOW)).toBeNull()
  })

  it('leaves out a dismissed PR until the dismissal ends', () => {
    const quiet = { active_at: days(4) }
    expect(quietPrOf(RESTING, [link(quiet, { quiet_until: days(-2) })], NOW)).toBeNull()
    expect(quietPrOf(RESTING, [link(quiet, { quiet_until: days(1) })], NOW)?.cause).toBe('quiet')
  })

  it('leaves out archived, running, waiting, asking and blocked agents', () => {
    const links = [link({ active_at: days(4) })]
    expect(quietPrOf({ ...RESTING, archived_at: days(1) }, links, NOW)).toBeNull()
    expect(quietPrOf({ ...RESTING, status: 'running' }, links, NOW)).toBeNull()
    expect(quietPrOf({ ...RESTING, status: 'waiting' }, links, NOW)).toBeNull()
    expect(quietPrOf({ ...RESTING, asking: true }, links, NOW)).toBeNull()
    expect(quietPrOf({ ...RESTING, blocked: 'Asks to use Bash' }, links, NOW)).toBeNull()
  })

  it('clears once the PR merges or closes', () => {
    expect(quietPrOf(RESTING, [link({ state: 'merged', active_at: days(4) })], NOW)).toBeNull()
    expect(quietPrOf(RESTING, [link({ state: 'closed', active_at: days(4) })], NOW)).toBeNull()
  })

  it('names the PR quiet the longest', () => {
    const other = 'https://github.com/acme/web/pull/8'
    const links = [link({ active_at: days(4) }), link({ active_at: days(9) }, { pr_url: other })]
    expect(quietPrOf(RESTING, links, NOW)?.url).toBe(other)
  })
})

describe('forgotten PRs in the store', () => {
  it('reads the links of agents not archived and dismisses one for a week as the user', async () => {
    await sql`INSERT INTO task (id, title, cwd, status, input_mode, created_at, updated_at, turn_ended_at) VALUES
      ('quiet-one', 'Quiet', '/tmp', 'idle', 'wake', ${days(9)}, ${days(9)}, ${days(9)}),
      ('quiet-gone', 'Gone', '/tmp', 'idle', 'wake', ${days(9)}, ${days(9)}, ${days(9)})`
    await tasks.linkPr('quiet-one', URL, 'user')
    await tasks.linkPr('quiet-gone', URL, 'user')
    await sql`UPDATE task SET archived_at = ${days(1)} WHERE id = 'quiet-gone'`
    await prWatch.save(URL, { state: 'open', conflicting: false, ci: null, review_ids: [], comment_ids: [] })

    const links = await quietLinksByTask()
    expect(links.has('quiet-gone')).toBe(false)
    expect(links.get('quiet-one')?.map((row) => [row.pr_url, row.turn_ended_at, row.quiet_until])).toEqual([
      [URL, days(9), null],
    ])

    await dismissQuietPr({ id: 'quiet-one', title: 'Quiet' }, URL, NOW)
    const [dismissed] = (await quietLinksByTask()).get('quiet-one') ?? []
    expect(dismissed?.quiet_until).toBe(new Date(NOW + QUIET_PR_DISMISS_MS).toISOString())
    const event = await auditEvents.latest('task.quiet_pr_dismissed')
    expect(event).toMatchObject({ actor: 'user', subject_id: 'quiet-one' })
    expect(event?.summary).toContain('for a week')
    await expect(dismissQuietPr({ id: 'quiet-one', title: 'Quiet' }, `${URL}0`, NOW)).rejects.toThrow(/not linked/)
  })
})
