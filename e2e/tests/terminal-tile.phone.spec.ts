import { existsSync, rmSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import type { TerminalStatus } from '@seti/shared'
import { paths } from './support/env.js'
import { apiData, expect, test } from './support/fixtures.js'
import { menu, menuButton } from './support/frame.js'
import { edgesAtRest, expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { run, screenOf, shellPid, stopAllTerminals } from './support/terminal.js'

test.beforeEach(async ({ request }) => {
  await stopAllTerminals(request)
})

const homeTerminal = (page: Page) => page.getByRole('dialog', { name: 'Home terminal' })
const hashOf = (page: Page) => new URL(page.url()).hash
const viewport = (page: Page) => page.viewportSize()?.height ?? 0

/** Taps More's Terminal tile and waits for the home shell to prompt. */
async function openFromTools(page: Page): Promise<void> {
  await menuButton(page).tap()
  const tile = menu(page).getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Terminal' })
  await expectTouchTarget(tile, 'Terminal tile', 'both')
  await tile.tap()
  await expect(homeTerminal(page)).toBeVisible()
  await expect(menu(page)).toHaveCount(0)
}

test("More's Terminal tile opens the home shell full screen and returns to the same one", async ({ page, request }) => {
  await page.goto('/#requests')
  await openFromTools(page)
  const dialog = homeTerminal(page)
  const edges = await edgesAtRest(page, dialog)
  expect(edges, 'the terminal fills the screen').toEqual({ top: 0, bottom: viewport(page), height: viewport(page) })
  await expect(dialog.getByRole('toolbar', { name: 'Terminal keys' })).toBeVisible()
  await expect(dialog.getByRole('tablist', { name: 'Terminals' }).getByRole('tab')).toHaveText(['Home'])
  await run(dialog, 'echo "at:$(pwd):" pid-$$')
  await expect(screenOf(dialog)).toContainText(`at:${paths.home}:`)
  const pid = await shellPid(screenOf(dialog))
  expect(pid).not.toBe('')
  await expectFitsPhone(page, 'the home terminal')

  const mark = path.join(paths.home, `tile-mark-${pid}`)
  await run(dialog, '(sleep 1; echo later-$((3+4)); : > tile-mark-$$) &')
  await dialog.getByRole('button', { name: 'Close', exact: true }).tap()
  await expect(dialog).toHaveCount(0)
  await expect.poll(() => hashOf(page)).toBe('#requests')
  const shells = async () => (await apiData<TerminalStatus[]>(request, '/terminals')).map((shell) => shell.task_id)
  await expect.poll(shells).toEqual([null])

  await expect.poll(() => existsSync(mark), 'the shell printed while out of sight').toBe(true)
  rmSync(mark)
  await openFromTools(page)
  await expect(dialog.getByRole('tablist', { name: 'Terminals' }).getByRole('tab')).toHaveText(['Home'])
  await expect(screenOf(dialog)).toContainText(`at:${paths.home}:`)
  await expect(screenOf(dialog)).toContainText('later-7')
  await run(dialog, 'echo again pid-$$')
  await expect.poll(async () => shellPid(screenOf(dialog))).toBe(pid)
  await expect.poll(shells).toEqual([null])
})
