import type { Page } from '@playwright/test'
import { expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { seedAgent } from './support/share-target.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const main = (page: Page) => page.getByRole('main')

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

  test('a phone starts an agent from the Calm box with thumb-sized controls', async ({ page, request }) => {
    await page.goto('/#agents/new')
    const box = main(page).getByTestId('message-box')
    await expect(box).toHaveCSS('border-top-left-radius', '22px')
    await expectFitsPhone(page, 'the Calm start page')
    await expectTouchTarget(main(page).getByRole('button', { name: 'Sandbox', exact: true }), 'Sandbox')
    await expectTouchTarget(box.getByRole('button', { name: 'Start agent' }), 'Start agent')
    await main(page).getByLabel('Message').fill('Phone start')
    await box.getByRole('button', { name: 'Start agent' }).tap()
    await expect(page).toHaveURL(/#agents\/[\da-f-]{36}$/)
    const id = new URL(page.url()).hash.split('/')[1] ?? ''
    await page.goto('/#agents')
    expect((await request.delete(`/api/tasks/${id}`)).ok()).toBe(true)
  })

  test('a phone reads an archived agent with the Restore note and nothing sideways', async ({ page }) => {
    const id = await seedAgent(unique('Phone archived'))
    expect((await page.request.post(`/api/tasks/${id}/archive`, { data: { remove_worktree: true } })).ok()).toBe(true)
    await page.goto(`/#agents/${id}`)
    await expect(main(page).getByText(/^Restore to continue/)).toBeVisible()
    await expectTouchTarget(main(page).getByRole('button', { name: 'Restore' }), 'Restore')
    await expectFitsPhone(page, 'an archived agent')
  })
})

test('with the Calm layout off a phone keeps the classic start page', async ({ page }) => {
  await page.goto('/#agents/new')
  await expect(main(page).getByTestId('message-box')).toHaveCount(0)
  await expect(main(page).getByRole('heading', { name: /^Your move/, level: 1 })).toBeVisible()
})
