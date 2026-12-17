import type { APIRequestContext } from '@playwright/test'
import type { NetworkHostsStatus } from '@seti/shared'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'
import { pickOption } from './support/select.js'

async function clearNetworkHosts(request: APIRequestContext): Promise<void> {
  const status = await apiData<NetworkHostsStatus>(request, '/access/network-hosts')
  for (const host of status.hosts) {
    await request.delete(`/api/access/network-hosts/${encodeURIComponent(host.alias)}`)
  }
}

test.describe('network hosts', () => {
  test.afterEach(async ({ request }) => {
    await clearNetworkHosts(request)
  })

  test('a host is added off for every agent, edited, put in a credential and deleted', async ({ page }) => {
    const alias = unique('staging-db')
    await page.goto('/#settings/network-hosts')
    const card = page.getByRole('main').getByRole('region', { name: 'Network hosts' })
    await expect(card).toContainText('No network hosts yet.')

    await card.getByRole('button', { name: 'New network host' }).click()
    const dialog = page.getByRole('dialog', { name: 'New network host' })
    await dialog.getByLabel('Alias').fill(alias)
    await dialog.getByLabel('Address').fill('db.example.com')
    await expect(dialog.getByLabel('TCP ports')).toHaveValue('5432')
    await pickOption(dialog.getByLabel('Kind'), 'RTP media')
    await expect(dialog.getByLabel('UDP ports')).toHaveValue('10000-20000')
    await expect(dialog.getByLabel('TCP ports')).toHaveValue('')
    await pickOption(dialog.getByLabel('Kind'), 'Postgres')
    await dialog.getByLabel('TCP ports').fill('22')
    await dialog.getByRole('button', { name: 'Add' }).click()
    await expect(toasts(page).filter({ hasText: 'Settings, SSH' })).toBeVisible()
    await dialog.getByLabel('TCP ports').fill('5432')
    await dialog.getByRole('button', { name: 'Add' }).click()
    await expect(dialog).toBeHidden()

    const row = card.getByRole('listitem', { name: alias })
    await expect(row).toContainText('db.example.com, TCP 5432')
    await expect(row).toContainText('Postgres')
    await expect(row.getByRole('switch', { name: `${alias} on by default` })).not.toBeChecked()

    await row.getByRole('button', { name: `Edit ${alias}` }).click()
    const edit = page.getByRole('dialog', { name: `Edit ${alias}` })
    await expect(edit.getByLabel('Alias')).toBeDisabled()
    await edit.getByLabel('TCP ports').fill('6543')
    await edit.getByRole('button', { name: 'Save' }).click()
    await expect(row).toContainText('db.example.com, TCP 6543')

    await page.goto('/#settings/credentials/default')
    const access = page.getByRole('main').getByRole('region', { name: 'Access' })
    const group = access.getByRole('region', { name: 'Network hosts' })
    await group.getByRole('switch', { name: alias, exact: true }).click()
    await expect(group.getByRole('switch', { name: alias, exact: true })).toBeChecked()

    await page.goto('/#settings/network-hosts')
    await expect(row).toContainText('In Default')
    await row.getByRole('button', { name: `Delete ${alias}` }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
    await expect(toasts(page).filter({ hasText: `Deleted ${alias}` })).toBeVisible()
    await expect(row).toBeHidden()
  })
})
