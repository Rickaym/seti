import { describe, expect, it } from 'vitest'
import {
  changedRecently,
  CLONE_IDLE_MS,
  finishedBasis,
  mainCheckoutReason,
  nightsBetween,
  stepFor,
  type Checkout,
} from './clone-judge.js'
import { heldFromList, heldFromSnapshot, heldMerged, prsOf, prStateOf, type HeldPr } from './clone-prs.js'

const DAY = 24 * 60 * 60_000
const AT = Date.parse('2026-12-10T02:00:00Z')

describe('when a clone is finished', () => {
  it('is finished once its PR merged or closed, or with no PR after two weeks unchanged', () => {
    expect(finishedBasis('merged', AT, AT)).toBe('merged')
    expect(finishedBasis('closed', AT, AT)).toBe('closed')
    expect(finishedBasis('open', AT - 90 * DAY, AT)).toBeNull()
    expect(finishedBasis(null, AT - CLONE_IDLE_MS + 60_000, AT)).toBeNull()
    expect(finishedBasis(null, AT - CLONE_IDLE_MS, AT)).toBe('idle')
  })

  it('counts a change in the last day as recent, unless it is the mark of its own slim', () => {
    expect(changedRecently(AT - 2 * 60_000, AT, null)).toBe(true)
    expect(changedRecently(AT - DAY - 1, AT, null)).toBe(false)
    expect(changedRecently(AT - 2 * 60_000, AT, AT - 2 * 60_000)).toBe(false)
    expect(changedRecently(AT - 60_000, AT, AT - 5 * 60_000)).toBe(true)
  })
})

describe('the two steps', () => {
  const SLIMMED = '2026-12-07T02:00:00.000Z'
  const row = (night: string | null, mark: number | null, slimmedAt: string | null = SLIMMED) => ({
    path: '/w/c',
    checked_at: null,
    finished_night: night,
    own_change_ms: mark,
    slimmed_at: slimmedAt,
  })
  const nightOf = (night: string) => Date.parse(`${night}T02:00:00Z`)

  it('slims on the first night, waits two nights, and removes on the fourth', () => {
    const mark = AT - 3 * DAY
    expect(stepFor(undefined, '2026-12-07', mark, nightOf('2026-12-07'))).toBe('slim')
    expect(stepFor(row(null, null), '2026-12-07', mark, nightOf('2026-12-07'))).toBe('slim')
    expect(stepFor(row('2026-12-07', mark), '2026-12-08', mark, nightOf('2026-12-08'))).toBe('wait')
    expect(stepFor(row('2026-12-07', mark), '2026-12-09', mark, nightOf('2026-12-09'))).toBe('wait')
    expect(stepFor(row('2026-12-07', mark), '2026-12-10', mark, nightOf('2026-12-10'))).toBe('remove')
    expect(nightsBetween('2026-12-07', '2026-12-10')).toBe(3)
  })

  it('never removes sooner by the clock, when the night is named in another zone or the slim time is unknown', () => {
    const mark = AT - 3 * DAY
    expect(stepFor(row('2026-12-07', mark), '2026-12-10', mark, Date.parse('2026-12-09T18:00:00Z'))).toBe('wait')
    expect(stepFor(row('2026-12-07', mark, null), '2026-12-10', mark, nightOf('2026-12-10'))).toBe('wait')
    expect(stepFor(row('2026-12-07', mark, null), '2026-12-11', mark, nightOf('2026-12-11'))).toBe('remove')
  })

  it('starts over with a slim when the clone changed after its slim', () => {
    const mark = AT - 3 * DAY
    expect(stepFor(row('2026-12-07', mark), '2026-12-10', mark + 5000, nightOf('2026-12-10'))).toBe('slim')
  })
})

describe('the main checkout', () => {
  const checkout = (dir: string, born: number | null, repository: string | null = 'acme/widget') => ({
    dir,
    owner: null,
    repository,
    born,
  })
  const onBranch = { branch: 'issue-1', defaults: ['main'] }

  it('is the checkout on the default branch, whatever its age', () => {
    const young = checkout('/w/young', AT)
    expect(mainCheckoutReason(young, { branch: 'main', defaults: ['main'] }, [young])).toContain('default branch')
  })

  it("is the oldest checkout of a repository among one owner's folders, and only that one", () => {
    const first = checkout('/w/first', AT - 10 * DAY)
    const later = checkout('/w/later', AT - DAY)
    const elsewhere: Checkout = { ...checkout('/w/agent-copy', AT - 20 * DAY), owner: 'agent' }
    const all = [first, later, elsewhere]
    expect(mainCheckoutReason(first, onBranch, all)).toContain('oldest checkout of acme/widget')
    expect(mainCheckoutReason(later, onBranch, all)).toBeNull()
    expect(mainCheckoutReason(elsewhere, onBranch, all)).toContain('oldest')
  })

  it('may be any checkout whose age, or a peer of the same repository, is unknown', () => {
    const known = checkout('/w/known', AT - DAY)
    const unknown = checkout('/w/unknown', null)
    expect(mainCheckoutReason(unknown, onBranch, [known, unknown])).toContain('age is unknown')
    expect(mainCheckoutReason(known, onBranch, [known, unknown])).toContain('no known age')
  })

  it('leaves a checkout with no remote to the unsaved-work rule', () => {
    const local = checkout('/w/local', AT, null)
    expect(mainCheckoutReason(local, onBranch, [local])).toBeNull()
  })
})

describe("a clone's PR from what Seti holds", () => {
  const merged = heldFromSnapshot('https://github.com/Acme/Widget/pull/7', {
    state: 'merged',
    conflicting: false,
    ci: { oid: 'c'.repeat(40), state: 'success' },
    head: { ref: 'issue-7', oid: 'a'.repeat(40) },
    review_ids: [],
    comment_ids: [],
  })
  const open: HeldPr[] = heldFromList(
    JSON.stringify({ v: 1, prs: [{ url: 'https://github.com/acme/widget/pull/9', head_ref: 'issue-9' }] }),
  )
  const held = [...(merged === null ? [] : [merged]), ...open]
  const clone = { slugs: ['acme/widget'], branch: 'issue-7', head: 'b'.repeat(40), defaults: ['main'] }

  it('finds the PR by branch or by a head commit it saw, in the same repository only', () => {
    expect(prStateOf(prsOf(clone, held))).toBe('merged')
    expect(prStateOf(prsOf({ ...clone, branch: null, head: 'c'.repeat(40) }, held))).toBe('merged')
    expect(prStateOf(prsOf({ ...clone, branch: 'issue-9' }, held))).toBe('open')
    expect(prStateOf(prsOf({ ...clone, slugs: ['acme/other'] }, held))).toBeNull()
    expect(prStateOf(prsOf({ ...clone, branch: 'issue-8' }, held))).toBeNull()
  })

  it('never takes the default branch for a PR branch, and an open PR wins over an ended one', () => {
    const onMain = heldFromSnapshot('https://github.com/acme/widget/pull/1', {
      state: 'merged',
      conflicting: false,
      ci: null,
      head: { ref: 'main', oid: null },
      review_ids: [],
      comment_ids: [],
    })
    expect(prsOf({ ...clone, branch: 'main' }, onMain === null ? [] : [onMain])).toEqual([])
    const again: HeldPr = {
      url: 'https://github.com/acme/widget/pull/10',
      slug: 'acme/widget',
      state: 'open',
      ref: 'issue-7',
      oids: [],
    }
    const reopened = [...held, again]
    expect(prStateOf(prsOf(clone, reopened))).toBe('open')
  })

  it("answers the unsaved-work rule's merged question from held head commits", async () => {
    const check = heldMerged(held)
    expect(await check(['Acme/Widget'], 'a'.repeat(40))).toBe(true)
    expect(await check(['acme/widget'], 'b'.repeat(40))).toBe(false)
    expect(heldFromList('not json')).toEqual([])
  })
})
