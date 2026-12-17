import type { APIRequestContext } from '@playwright/test'
import { codexKey, codexOff, codexStandIn, PINNED_CODEX } from './support/codex.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { closeList, openList } from './support/select.js'

test.use({ failureToasts: true })

const OLD = '0.1.0'
const REASON = `The program you named reports ${OLD}; this Seti needs ${PINNED_CODEX}`

async function codexOnOldProgram(request: APIRequestContext): Promise<void> {
  const response = await request.put('/api/runtimes/codex', { data: { enabled: true, program: codexStandIn(OLD) } })
  expect(response.ok(), 'PUT /api/runtimes/codex').toBe(true)
  await codexKey(request)
}

test('a phone hears once that Codex cannot start, sees why in the model list, and fixes it', async ({
  page,
  request,
}) => {
  await codexOff(request)
  try {
    await codexOnOldProgram(request)
    await page.goto('/#agents/new')
    const bar = page.locator('[data-notice-bar]')
    await expect(bar).toContainText('Codex cannot start')
    await expectFitsPhone(page, 'Start page with a runtime that cannot start')

    const model = page.getByRole('main').getByRole('combobox', { name: 'Model' })
    const list = await openList(model)
    const codex = list.getByRole('group', { name: 'Codex' })
    await expect(codex.getByTestId('runtime-failing')).toHaveText(`Cannot start. ${REASON}.`)
    await expectTouchTarget(codex.getByRole('option', { name: 'Settings' }))
    await closeList(page)

    await page.goto('/#settings/runtimes')
    const card = page.getByRole('main').getByRole('region', { name: 'Codex' })
    const fix = card.getByTestId('codex-program-fix')
    await fix.scrollIntoViewIfNeeded()
    await expect(fix).toContainText(REASON)
    await expect(card.getByRole('heading', { name: 'Codex' }).locator('svg')).toHaveCount(1)
    await expectTouchTarget(card.getByRole('button', { name: "Seti's Codex" }))
    await expectTouchTarget(card.getByRole('button', { name: 'Change path' }))
    await expectFitsPhone(page, 'Runtimes with a program of the wrong version')
    await page.reload()
    await expect(fix).toBeVisible()
    await expect(page.locator('[data-notice-bar]'), 'Settings, Runtimes raises no notice').toBeHidden()
  } finally {
    await codexOff(request)
  }
})
