import { expect, test, unique } from './support/fixtures.js'
import { mostRetyping, runningAgent, takeLineFrames, updateAgent, watchLineFrames } from './support/line-motion.js'

const AGENTS = 40

test('with many agents only a handful of visible lines retype, and rows scrolled away start none', async ({ page }) => {
  const ids: string[] = []
  for (let n = 0; n < AGENTS; n++) {
    ids.push(await runningAgent(unique(`Many ${String(n)}`), `Checking part ${String(n)}`))
  }
  await watchLineFrames(page)
  await page.goto(`/#agents/${ids[0] ?? ''}`)
  const rows = page.locator('[data-task-id] [data-testid="status-line"]')
  await expect(rows.first()).toBeVisible()
  const onScreen = await page.evaluate((all) => {
    const seen = (element: Element) => {
      const box = element.getBoundingClientRect()
      let [top, bottom] = [Math.max(0, box.top), Math.min(window.innerHeight, box.bottom)]
      for (let node = element.parentElement; node !== null; node = node.parentElement) {
        if (getComputedStyle(node).overflow !== 'visible') {
          const outer = node.getBoundingClientRect()
          ;[top, bottom] = [Math.max(top, outer.top), Math.min(bottom, outer.bottom)]
        }
      }
      return top < bottom
    }
    return all.filter((id) => {
      const line = document.querySelector(`[data-task-id="${id}"] [data-testid="status-line"]`)
      return line !== null && seen(line)
    })
  }, ids)
  const away = ids.filter((id) => !onScreen.includes(id))
  expect(onScreen.length, 'some rows show').toBeGreaterThan(0)
  expect(away.length, 'some rows are scrolled away').toBeGreaterThan(0)
  expect(await takeLineFrames(page)).toEqual([])

  for (const [n, id] of ids.entries()) {
    await updateAgent(id, 'status_line', `Checking part ${String(n)} again`)
  }
  for (const id of onScreen) {
    await expect(page.locator(`[data-task-id="${id}"] [data-testid="status-line"]`)).toHaveText(/ again$/u, {
      timeout: 15_000,
    })
  }
  await expect(page.locator('[data-line-typing]')).toHaveCount(0)
  const frames = await takeLineFrames(page)
  expect(frames.length, 'visible rows retype').toBeGreaterThan(0)
  expect(
    frames.filter((frame) => frame.task !== null && away.includes(frame.task)),
    'rows scrolled away start nothing',
  ).toEqual([])
  expect(await mostRetyping(page), 'only a handful retype at once').toBeLessThanOrEqual(4)
})
