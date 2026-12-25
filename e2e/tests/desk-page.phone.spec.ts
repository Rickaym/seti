import { randomUUID } from 'node:crypto'
import { expectDeskFormOnItsRoom, paintDesk, seedDeskAgent } from './support/desks.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('a desk fits a phone: its cards, its form and a send', async ({ page }) => {
  const title = `Phone desk ${randomUUID().slice(0, 6)}`
  const id = await seedDeskAgent(page, title)
  await paintDesk(page, id)
  await page.goto(`/#agents/${id}`)
  const main = page.getByRole('main')
  await expect(main.getByRole('article', { name: 'Monitors for home' })).toBeVisible()
  const form = main.getByRole('form', { name: 'Desk form' })
  const ask = form.getByRole('button', { name: 'Ask a question' })
  await expect(form.getByRole('textbox')).toHaveCount(0)
  await expectTouchTarget(ask)
  await ask.tap()
  for (const name of ['Ask a question', 'Send']) {
    await expectTouchTarget(form.getByRole('button', { name }))
  }
  await expectTouchTarget(main.getByRole('article', { name: 'Monitors for home' }).getByRole('button', { name: 'Yes' }))
  await expectFitsPhone(page, 'desk page')
  await expectDeskFormOnItsRoom(page)
  await form.getByRole('textbox', { name: 'Your question' }).fill('Is there a bike rack?')
  await form.getByRole('button', { name: 'Send' }).tap()
  await expect(main.getByText('Is there a bike rack?')).toBeVisible()
  await expect(form.getByRole('textbox')).toHaveCount(0)
  await expect(form.locator('[data-desk-fields]')).toHaveCount(0)
  await expectFitsPhone(page, 'desk page after a send')
})
