import { randomUUID } from 'node:crypto'
import type { ContextPackSummary } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { apiData, expect, test, toasts } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { tapOption } from './support/select.js'

const WATCHER = 'Watcher: you monitor channels and route what needs action.\n- One line per issue.'

const seedPinned = async (title: string) => seedIdleAgent(title, { pinned: true })

test('the role picker and the new role editor fit a phone', async ({ page }) => {
  const title = `Phone watcher ${randomUUID().slice(0, 6)}`
  const id = await seedPinned(title)
  await page.goto(`/#agents/${id}`)
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: title, level: 2 })).toBeVisible()
  await main.getByRole('button', { name: 'Agent settings' }).tap()
  const details = page.getByRole('dialog').getByLabel('Agent details')
  await expect(details.getByRole('combobox', { name: 'Role' })).toHaveText('None')
  await expectFitsPhone(page, 'agent details without a role')
  await tapOption(details.getByRole('combobox', { name: 'Role' }), 'New role...')

  const dialog = page.getByRole('dialog', { name: `New role for ${title}` })
  await dialog.getByRole('textbox', { name: 'Role content' }).fill(WATCHER)
  await expectFitsPhone(page, 'new role editor')
  await dialog.getByRole('button', { name: 'Save' }).tap()
  await expect(toasts(page).filter({ hasText: 'Applies from the next turn' })).toBeVisible()
  const linked = await apiData<ContextPackSummary[]>(page.request, `/tasks/${id}/context-packs`)
  const role = linked.find((pack) => pack.kind === 'role')
  expect(role?.name).toBe(`${title} role`)

  await main.getByRole('button', { name: 'Agent settings' }).tap()
  await expect(details.getByTestId('task-role')).toContainText('Watcher: you monitor channels')
  await expectFitsPhone(page, 'agent details with a role')
  await page.request.delete(`/api/context/packs/${role?.id ?? ''}`)
})
