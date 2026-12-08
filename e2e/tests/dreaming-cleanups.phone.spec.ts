import fs from 'node:fs'
import { dreamNow, dreamt, idleAgent, staleLeftover } from './support/dreams.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectSwitchTarget, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.afterEach(async ({ request }) => {
  await request.put('/api/dreams/settings', { data: { cleanups: false } })
})

test('the Tidy switch and the trash a dream filled fit a phone', async ({ page, request }) => {
  await page.goto('/#settings/agents')
  const tidy = page.getByRole('region', { name: 'Dreaming' }).getByRole('switch', { name: 'Tidy' })
  await tidy.scrollIntoViewIfNeeded()
  await expectSwitchTarget(tidy)
  await tidy.tap()
  await expect(tidy).toHaveAttribute('aria-checked', 'true')
  await expectFitsPhone(page, 'the Dreaming card with Tidy')

  const id = await idleAgent(request)
  const leftover = await staleLeftover(request, id)
  await dreamNow(request)
  await dreamt(request, id)
  await expect.poll(() => fs.existsSync(leftover)).toBe(false)

  await page.goto('/#settings/storage')
  const restore = page.getByRole('region', { name: 'Trash' }).getByRole('button', { name: `Restore ${leftover}` })
  await restore.scrollIntoViewIfNeeded()
  await expectTouchTarget(restore)
  await expectFitsPhone(page, 'the trash card')
  await restore.tap()
  await expect(restore).toBeHidden()
  expect(fs.existsSync(leftover)).toBe(true)
})
