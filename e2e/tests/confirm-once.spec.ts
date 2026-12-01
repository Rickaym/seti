import { randomUUID } from 'node:crypto'
import { commandCard, reply, restartsOf, slowAndCount } from './support/confirm-once.js'
import { openSeedDb } from './support/db.js'
import { paths } from './support/env.js'
import { expect, test, unique } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { startSessionAgent } from './support/restart.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('/seti:restart restarts once for a double Enter, a double click or Enter then a click', async ({
  page,
  request,
}) => {
  const { id } = await startSessionAgent(request)
  const sent = await slowAndCount(page, 'seti-commands')
  await page.goto(`/#agents/${id}`)
  const box = reply(page)
  const card = commandCard(page, 'restart')
  const go = card.getByRole('button', { name: /Restart$/ })
  const ask = async () => {
    await box.click()
    await box.pressSequentially('/seti:restart ')
    await box.press('Enter')
    await expect(go).toBeFocused()
  }

  await ask()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await test.info().attach('pending', { body: await card.screenshot(), contentType: 'image/png' })
  await expect(card).toBeHidden()
  await expect(box).toHaveValue('')
  await expect.poll(async () => restartsOf(request, id)).toBe(1)
  expect(sent()).toBe(1)

  await ask()
  await go.dblclick()
  await expect(card).toBeHidden()
  await expect.poll(async () => restartsOf(request, id)).toBe(2)
  expect(sent()).toBe(2)

  await ask()
  await page.keyboard.press('Enter')
  await go.click({ force: true })
  await expect(card).toBeHidden()
  await expect.poll(async () => restartsOf(request, id)).toBe(3)
  expect(sent()).toBe(3)
})

test('Restart in the settings footer restarts once for a double click', async ({ page, request }) => {
  const { id } = await startSessionAgent(request)
  const sent = await slowAndCount(page, 'session/restart')
  await page.goto(`/#agents/${id}`)
  await page.getByRole('main').getByRole('button', { name: 'Agent settings' }).click()
  await page.getByRole('button', { name: 'Restart session' }).click()
  const dialog = page.getByRole('dialog', { name: 'Restart session' })
  const go = dialog.getByRole('button', { name: 'Restart', exact: true })
  await go.dblclick()
  await expect(go).toBeDisabled()
  await expect(dialog).toBeHidden()
  await expect.poll(async () => restartsOf(request, id)).toBe(1)
  expect(sent()).toBe(1)
})

test('focus returns to the reply box after a command is confirmed, cancelled or closed with Esc', async ({ page }) => {
  const db = openSeedDb()
  const id = randomUUID()
  await db.idleTask(id, unique('Focus'), paths.checkout, new Date().toISOString())
  await db.close()
  await page.goto(`/#agents/${id}`)
  const box = reply(page)
  const turnOn = commandCard(page, 'bypass').getByRole('button', { name: 'Turn on' })
  await box.click()
  await box.pressSequentially('/seti:bypass 2 ')

  await box.press('Enter')
  await expect(turnOn).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(box).toBeFocused()
  await expect(box).toHaveValue('/seti:bypass 2 ')

  await box.press('Enter')
  await expect(turnOn).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Enter')
  await expect(box).toBeFocused()
  await page.keyboard.type('x')
  await expect(box).toHaveValue('/seti:bypass 2 x')
  await page.keyboard.press('Backspace')

  await box.press('Enter')
  await expect(turnOn).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(box).toHaveValue('')
  await expect(box).toBeFocused()
  await page.keyboard.type('/seti:bypass off ')
  await page.keyboard.press('Enter')
  await expect(box).toHaveValue('')
  await expect(box).toBeFocused()
  await page.keyboard.type('next')
  await expect(box).toHaveValue('next')
})
