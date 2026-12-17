import { expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone, expectSwitchTarget, expectTouchTarget } from './support/phone-layout.js'

test('network hosts fit a phone, the list and the dialog alike', async ({ page, request }) => {
  const alias = unique('a-rather-long-staging-database')
  await request.post('/api/access/network-hosts', {
    data: {
      alias,
      address: 'aws-0-eu-central-1.pooler.example.com',
      kind: 'sip',
      rules: [
        { protocol: 'tcp', from: 5060, to: 5061 },
        { protocol: 'udp', from: 10_000, to: 20_000 },
      ],
    },
  })
  await page.goto('/#settings/network-hosts')
  const row = page.getByRole('main').getByRole('listitem', { name: alias })
  await expect(row).toContainText('TCP 5060-5061; UDP 10000-20000')
  await expectFitsPhone(page, 'network hosts')
  await expectTouchTarget(row.getByRole('button', { name: `Edit ${alias}` }))
  await expectTouchTarget(row.getByRole('button', { name: `Delete ${alias}` }))
  await expectSwitchTarget(row.getByRole('switch', { name: `${alias} on by default` }))

  await row.getByRole('button', { name: `Edit ${alias}` }).tap()
  const dialog = page.getByRole('dialog', { name: `Edit ${alias}` })
  await expect(dialog.getByLabel('UDP ports')).toHaveValue('10000-20000')
  await expectFitsPhone(page, 'network host dialog')
  await expectTouchTarget(dialog.getByRole('button', { name: 'Save' }))
  await dialog.getByRole('button', { name: 'Cancel' }).tap()
  await expect(dialog).toBeHidden()
  await request.delete(`/api/access/network-hosts/${encodeURIComponent(alias)}`)
})
