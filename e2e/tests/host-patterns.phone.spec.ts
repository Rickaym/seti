import { DEFAULT_ALLOWED_DOMAINS, type SandboxPolicyInput, type TaskAccessView } from '@seti/shared'
import { seedChangeRequest } from './support/change-requests.js'
import { apiData, expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

const LOGS = 'productionresultssa{n}.blob.core.windows.net'
const DEFAULT_POLICY: SandboxPolicyInput = {
  enabled: true,
  allowed_domains: [...DEFAULT_ALLOWED_DOMAINS],
  hidden_paths: [],
}

test('a host request is edited into a pattern on the phone and allowed with a tap', async ({ page, request }) => {
  const change = { kind: 'allow_host', host: 'productionresultssa31.blob.core.windows.net', port: 443 }
  const { taskId } = await seedChangeRequest(change, 'Asks for a GitHub Actions log host')

  await page.goto(`/#agents/${taskId}`)
  const card = page.getByRole('main').getByRole('region', { name: /^Change request: / })
  const suggestion = card.getByRole('button', { name: 'Allow all GitHub Actions log hosts' })
  await card.scrollIntoViewIfNeeded()
  await expectTouchTarget(suggestion)
  await expectFitsPhone(page, 'host request with a suggestion')
  const edit = card.getByRole('button', { name: 'Edit host' })
  await expectTouchTarget(edit)
  await edit.tap()
  const field = card.getByRole('textbox', { name: 'Host to allow' })
  await expectTouchTarget(field)
  await field.fill(LOGS)
  await expect(card.getByLabel('Preview')).toContainText('Matches productionresultssa31.blob.core.windows.net')
  await expectFitsPhone(page, 'host request being edited')
  await card.getByRole('button', { name: 'Allow', exact: true }).tap()
  await expect(card).toHaveCount(0)
  expect((await apiData<TaskAccessView>(request, `/tasks/${taskId}/access`)).hosts).toEqual([`${LOGS}:443`])
})

test.describe('Settings', () => {
  test.afterEach(async ({ request }) => {
    expect((await request.put('/api/sandbox', { data: DEFAULT_POLICY })).ok()).toBe(true)
  })

  test('the pattern suggestion fits the phone and replaces the hosts with a tap', async ({ page, request }) => {
    const hosts = [3, 4].map((n) => `productionresultssa${String(n)}.blob.core.windows.net:443`)
    const data = { ...DEFAULT_POLICY, allowed_domains: [...DEFAULT_ALLOWED_DOMAINS, ...hosts] }
    expect((await request.put('/api/sandbox', { data })).ok()).toBe(true)

    await page.goto('/#settings/sandbox')
    const suggestions = page.getByRole('main').getByRole('list', { name: 'Pattern suggestions' })
    const replace = suggestions.getByRole('button', { name: 'Replace' })
    await replace.scrollIntoViewIfNeeded()
    await expectTouchTarget(replace)
    await expectFitsPhone(page, 'pattern suggestion')
    await replace.tap()
    await expect(page.getByRole('main').getByRole('list', { name: 'Host patterns' })).toContainText(`${LOGS}:443`)
  })
})
