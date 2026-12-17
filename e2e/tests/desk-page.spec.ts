import { randomUUID } from 'node:crypto'
import { PAGE_DESK, seedDeskAgent } from './support/desks.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('a person uses a desk: the cards from the agent, the form, and an answer to a card', async ({ page }) => {
  const title = `Onboarding helper ${randomUUID().slice(0, 6)}`
  const id = await seedDeskAgent(page, title)
  await page.goto('/#desks')
  await page
    .getByRole('main')
    .getByRole('button', { name: new RegExp(title) })
    .click()
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: title, level: 1 })).toBeVisible()
  await expect(main.getByText(PAGE_DESK.intro)).toBeVisible()

  const welcome = main.getByRole('article', { name: 'Welcome to Acme' })
  await expect(welcome).toContainText(`From ${title}`)
  await expect(welcome.getByRole('link')).toHaveCount(1)
  await expect(welcome.getByRole('link', { name: /Office map/ }).getByTestId('link-host')).toHaveText('maps.example')
  await expect(welcome.locator('strong')).toHaveText('Start onboarding')

  const form = main.getByRole('form', { name: 'Desk form' })
  await form.getByRole('button', { name: 'Ask a question' }).click()
  await form.getByRole('textbox', { name: 'Your question' }).fill('Where do I park on my first day?')
  await form.getByRole('button', { name: 'Send' }).click()
  await expect(main.getByText('Where do I park on my first day?')).toBeVisible()
  await expect(main.getByText(/local sign-in \u00b7 Ask a question/)).toBeVisible()
  await expect(main.getByText('No answer this time')).toBeVisible({ timeout: 30_000 })

  const monitors = main.getByRole('article', { name: 'Monitors for home' })
  await monitors.getByRole('button', { name: 'Yes' }).click()
  await expect(main.getByText(/a reply to card \d+/)).toBeVisible()

  await form.getByRole('button', { name: 'Start onboarding' }).click()
  await expect(form.getByRole('button', { name: 'Send' })).toBeDisabled()
  await form.getByRole('group', { name: 'Team' }).getByRole('button', { name: 'Platform' }).click()
  await expect(form.getByRole('button', { name: 'Send' })).toBeEnabled()

  await main.getByRole('button', { name: 'Chat' }).click()
  await expect(page).toHaveURL(new RegExp(`#agents/${id}`))
})
