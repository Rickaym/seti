import { randomUUID } from 'node:crypto'
import { seedDeskAgent } from './support/desks.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('a desk fits a phone: its cards, its form and a send', async ({ page }) => {
  const title = `Phone desk ${randomUUID().slice(0, 6)}`
  const id = await seedDeskAgent(page, title)
  await page.goto(`/#desks/${id}`)
  const main = page.getByRole('main')
  await expect(main.getByRole('article', { name: 'Monitors for home' })).toBeVisible()
  const form = main.getByRole('form', { name: 'Desk form' })
  for (const name of ['Ask a question', 'Send']) {
    await expectTouchTarget(form.getByRole('button', { name }))
  }
  await expectTouchTarget(main.getByRole('article', { name: 'Monitors for home' }).getByRole('button', { name: 'Yes' }))
  await expectFitsPhone(page, 'desk page')
  await form.getByRole('textbox', { name: 'Your question' }).fill('Is there a bike rack?')
  await form.getByRole('button', { name: 'Send' }).tap()
  await expect(main.getByText('Is there a bike rack?')).toBeVisible()
  await expectFitsPhone(page, 'desk page after a send')
})
