import { randomUUID } from 'node:crypto'
import { commandCard, reply, restartsOf, slowAndCount } from './support/confirm-once.js'
import { openSeedDb } from './support/db.js'
import { paths } from './support/env.js'
import { expect, test, unique } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { startSessionAgent } from './support/restart.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('/seti:restart restarts once for a double tap on a phone', async ({ page, request }) => {
  const { id } = await startSessionAgent(request)
  const sent = await slowAndCount(page, 'seti-commands')
  await page.goto(`/#agents/${id}`)
  const box = reply(page)
  await box.tap()
  await box.pressSequentially('/seti:restart ')
  await page.getByRole('button', { name: 'Run command' }).tap()
  const card = commandCard(page, 'restart')
  const go = card.getByRole('button', { name: /Restart$/ })
  await go.tap()
  await go.tap({ force: true })
  await test.info().attach('phone-pending', { body: await page.screenshot(), contentType: 'image/png' })
  await expect(card).toBeHidden()
  await expect(box).toHaveValue('')
  await expect.poll(async () => restartsOf(request, id)).toBe(1)
  expect(sent()).toBe(1)
})

test('a phone confirmation gives focus back only where it was before', async ({ page }) => {
  const db = openSeedDb()
  const id = randomUUID()
  await db.idleTask(id, unique('Phone focus'), paths.checkout, new Date().toISOString())
  await db.close()
  await page.goto(`/#agents/${id}`)
  const box = reply(page)
  const card = commandCard(page, 'bypass')
  const run = page.getByRole('button', { name: 'Run command' })
  await box.tap()
  await box.pressSequentially('/seti:bypass 2 ')

  await run.tap()
  await card.getByRole('button', { name: 'Cancel' }).tap()
  await expect(card).toBeHidden()
  await expect(box).toBeFocused()
  await expect(box).toHaveValue('/seti:bypass 2 ')

  await box.blur()
  await run.tap()
  await card.getByRole('button', { name: 'Cancel' }).tap()
  await expect(card).toBeHidden()
  await expect(box).not.toBeFocused()

  await box.tap()
  await run.tap()
  await card.getByRole('button', { name: 'Turn on' }).tap()
  await expect(box).toHaveValue('')
  await expect(box).toBeFocused()
  await page.keyboard.type('next')
  await expect(box).toHaveValue('next')
})
