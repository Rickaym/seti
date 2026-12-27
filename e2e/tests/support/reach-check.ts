import { expect, type Page } from '@playwright/test'
import { PAGE_BAR_PX, PAGE_TITLE_TYPE, pageBarProblems } from './page-bars.js'
import { REACH_EXEMPT, type ReachRule } from './reach-allowlist.js'
import { CORNER_PROBE, squareChips } from './reach-corners.js'
import { CONTROLS, reachProblems, type ReachProbe } from './reach-probe.js'
import { cutOffContent } from './reach-scroll.js'

/** The smallest side a control needs for a finger. */
export const TARGET_PX = 44

/** How long the end-of-spec check waits for animations, so an endless one cannot stall it. */
const SETTLE_LIMIT_MS = 3000

/** Waits for fonts and every finite animation, so boxes read where they rest. */
export const settled = async (page: Page, limitMs = 0) =>
  page.evaluate(async (limit) => {
    await document.fonts.ready
    const finite = document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
    const done = Promise.all(finite.map(async (animation) => animation.finished.catch(() => undefined)))
    await (limit > 0 ? Promise.race([done, new Promise((resolve) => setTimeout(resolve, limit))]) : done)
  }, limitMs)

const exemptFor = (rule: ReachRule) =>
  REACH_EXEMPT.filter((entry) => entry.rules.includes(rule))
    .map((entry) => entry.selector)
    .join(',')

async function probe(page: Page, phone: boolean): Promise<string[]> {
  await settled(page, SETTLE_LIMIT_MS)
  const exempt = { name: exemptFor('name'), target: exemptFor('target'), scroll: exemptFor('scroll') }
  const args: ReachProbe = { controls: CONTROLS, targets: phone, minTarget: TARGET_PX, exempt }
  const named = await page.evaluate(reachProblems, args)
  const cut = await page.evaluate(cutOffContent, { controls: CONTROLS, exempt: exempt.scroll })
  const bars = phone ? await page.evaluate(pageBarProblems, { height: PAGE_BAR_PX, type: PAGE_TITLE_TYPE }) : []
  const corners = await page.evaluate(squareChips, { ...CORNER_PROBE, exempt: exemptFor('corners') })
  return [...named, ...cut, ...bars, ...corners]
}

/** Probes the page, once more after it loads when it was navigating away. */
const probeLoaded = async (page: Page, phone: boolean): Promise<string[]> =>
  probe(page, phone).catch(async (error: unknown) => {
    if (!(error instanceof Error) || !/context was destroyed|navigation/i.test(error.message)) {
      throw error
    }
    await page.waitForLoadState()
    return probe(page, phone)
  })

/**
 * The page as a spec left it: every control has an accessible name, every control on a phone
 * takes taps on at least 44 by 44 pixels, no clipping box hides content no scroll reaches, and
 * no small filled chip, badge or dot keeps four square corners.
 * On a phone every page header also has the shared height and title type, and nothing scrolls
 * sideways. A part that arrives during the check is still opening, so a problem counts only when
 * a second look, once that part has settled, finds one too.
 */
export async function expectReach(page: Page, phone: boolean): Promise<void> {
  const first = await probeLoaded(page, phone)
  const problems = first.length === 0 ? first : await probeLoaded(page, phone)
  expect(problems, 'reach check (see CONTRIBUTING.md, Tests)').toEqual([])
}
