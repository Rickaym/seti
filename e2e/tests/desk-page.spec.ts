import { randomUUID } from 'node:crypto'
import { expectDeskFormOnItsRoom, paintDesk, PAGE_DESK, seedDeskAgent } from './support/desks.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('a person uses a desk: the cards from the agent, the form, and an answer to a card', async ({ page }) => {
  const title = `Onboarding helper ${randomUUID().slice(0, 6)}`
  const id = await seedDeskAgent(page, title)
  await paintDesk(page, id)
  await page.goto('/#desks')
  await page
    .getByRole('main')
    .getByRole('button', { name: new RegExp(title) })
    .click()
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: title, level: 2 })).toBeVisible()
  await expect(main.getByText(PAGE_DESK.intro)).toBeVisible()

  const welcome = main.getByRole('article', { name: 'Welcome to Acme' })
  await expect(welcome.getByTestId('card-agent')).toHaveText(`Agent ${title}`)
  await expect(welcome.getByRole('link')).toHaveCount(1)
  await expect(welcome.getByRole('link', { name: /Office map/ }).getByTestId('link-host')).toHaveText('maps.example')
  await expect(welcome.locator('strong')).toHaveText('Start onboarding')

  const form = main.getByRole('form', { name: 'Desk form' })
  const ask = form.getByRole('button', { name: 'Ask a question' })
  const question = form.getByRole('textbox', { name: 'Your question' })
  await expect(question).toHaveCount(0)
  await expect(form.getByRole('button', { name: 'Send' })).toHaveCount(0)
  const fold = form.locator('[data-unfold]')
  const fieldsArea = form.locator('[data-desk-fields]')
  await ask.click()
  await expect(fold).toHaveAttribute('data-unfold', 'open')
  await expect(form.locator('[data-send-reveal]')).toHaveAttribute('data-send-reveal', 'open')
  await expectDeskFormOnItsRoom(page)
  await question.fill('Draft')
  await ask.click()
  await expect(question).toHaveCount(0)
  await expect(fold).toHaveAttribute('data-unfold', 'closed')
  await expect(form.locator('[data-send-reveal]')).toHaveAttribute('data-send-reveal', 'closed')
  await expect(fieldsArea).toHaveCount(0)
  await ask.click()
  await expect(question).toHaveValue('Draft')
  await form.getByRole('textbox', { name: 'Your question' }).fill('Where do I park on my first day?')
  await form.getByRole('button', { name: 'Send' }).click()
  await expect(question).toHaveCount(0)
  await expect(main.getByText('Where do I park on my first day?')).toBeVisible()
  await expect(main.getByText(/local sign-in \u00b7 Ask a question/)).toBeVisible()
  await expect(main.getByText('No answer this time')).toBeVisible({ timeout: 30_000 })

  const monitors = main.getByRole('article', { name: 'Monitors for home' })
  await monitors.getByRole('button', { name: 'Yes' }).click()
  await expect(main.getByText(/a reply to card \d+/)).toBeVisible()
  await expect(monitors.getByText('Answered')).toBeVisible()
  await expect(monitors.getByRole('button', { name: 'No' })).toBeDisabled()

  await ask.click()
  await expect(question).toBeVisible()
  await form.getByRole('button', { name: 'Start onboarding' }).click()
  await expect(question).toHaveCount(0)
  await expect(fieldsArea).toHaveCount(1)
  await expect(form.getByRole('button', { name: 'Send' })).toBeDisabled()
  await form.getByRole('group', { name: 'Team' }).getByRole('button', { name: 'Platform' }).click()
  await expect(form.getByRole('button', { name: 'Send' })).toBeEnabled()

  await expect(main.getByPlaceholder('Message the agent')).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`#agents/${id}`))
  await expect(main.getByText('Shared desk', { exact: true })).toBeVisible()
  await page.reload()
  await expect(main.getByText(PAGE_DESK.intro)).toBeVisible()
  await expect(main.getByRole('button', { name: 'Agent settings' })).toBeVisible()
})

test('an agent named Seti cannot make its card read as Seti asking', async ({ page }) => {
  const id = await seedDeskAgent(page, `Desk ${randomUUID().slice(0, 6)}`, {
    title: 'Seti: sign in again',
    choices: ['Allow', 'Deny'],
  })
  expect((await page.request.patch(`/api/tasks/${id}`, { data: { title: 'Seti' } })).ok()).toBe(true)
  await page.goto(`/#desks/${id}`)
  const main = page.getByRole('main')
  const card = main.getByRole('article', { name: '\u201cSeti: sign in again\u201d' })
  await expect(card.getByTestId('card-agent')).toHaveText('Agent \u201cSeti\u201d')
  await expect(card.getByRole('heading', { level: 3 })).toHaveText('\u201cSeti: sign in again\u201d')
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('\u201cSeti\u201d')
  await expect(main.getByText(/^(From )?Seti\b/)).toHaveCount(0)
})
