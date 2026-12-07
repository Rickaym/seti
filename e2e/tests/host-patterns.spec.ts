import {
  DEFAULT_ALLOWED_DOMAINS,
  type AuditPage,
  type SandboxPolicyInput,
  type SandboxStatus,
  type TaskAccessView,
} from '@seti/shared'
import { seedChangeRequest } from './support/change-requests.js'
import { apiData, armed, expect, test, toasts } from './support/fixtures.js'

const LOGS = 'productionresultssa{n}.blob.core.windows.net'
const LOG_HOSTS = [8, 12, 19].map((n) => `productionresultssa${String(n)}.blob.core.windows.net:443`)
const DEFAULT_POLICY: SandboxPolicyInput = {
  enabled: true,
  allowed_domains: [...DEFAULT_ALLOWED_DOMAINS],
  hidden_paths: [],
}

test('a host request is edited into a pattern before Allow, with a live preview', async ({ page, request }) => {
  const change = { kind: 'allow_host', host: 'productionresultssa8.blob.core.windows.net', port: 443 }
  const { taskId, requestId } = await seedChangeRequest(change, 'Asks for a GitHub Actions log host')

  await page.goto(`/#agents/${taskId}`)
  const card = page.getByRole('main').getByRole('region', { name: /^Change request: / })
  await expect(card.getByRole('button', { name: 'Allow all GitHub Actions log hosts' })).toBeVisible()
  await expect(card).toContainText(LOGS)
  await card.getByRole('button', { name: 'Edit host' }).click()
  const field = card.getByRole('textbox', { name: 'Host to allow' })
  await expect(field).toHaveValue('productionresultssa8.blob.core.windows.net')

  await field.fill('*.blob.core.windows.net')
  await expect(card.getByRole('alert')).toContainText('any Azure storage account, including ones other people control')
  await expect(card.getByRole('button', { name: 'Allow', exact: true })).toBeDisabled()
  await field.fill('other.example.com')
  await expect(card.getByLabel('Preview')).toContainText('Does not match productionresultssa8.blob.core.windows.net')
  await field.fill(LOGS)
  await expect(card.getByLabel('Preview')).toContainText('Matches productionresultssa8.blob.core.windows.net')
  await expect(card).toContainText(`Let this agent reach ${LOGS}:443?`)
  await expect(card).toContainText(`+ ${LOGS}:443`)
  await expect(card).toContainText('Anyone can create an Azure storage account named to fit productionresultssa{n}')
  await card.getByRole('button', { name: 'Allow', exact: true }).click()
  await expect(card).toHaveCount(0)

  expect((await apiData<TaskAccessView>(request, `/tasks/${taskId}/access`)).hosts).toEqual([`${LOGS}:443`])
  const audit = await apiData<AuditPage>(request, '/audit?kind=task.change_allowed&limit=1')
  expect(audit.events[0]).toMatchObject({
    actor: 'user',
    detail: {
      request_id: requestId,
      change: 'access to productionresultssa8.blob.core.windows.net:443',
      allowed: `${LOGS}:443`,
    },
  })
})

test('the GitHub Actions log suggestion allows the pattern in one click', async ({ page, request }) => {
  const change = { kind: 'allow_host', host: 'productionresultssa5.blob.core.windows.net', port: 443 }
  const { taskId } = await seedChangeRequest(change, 'Asks for a GitHub Actions log host')
  await page.goto(`/#agents/${taskId}`)
  const card = page.getByRole('main').getByRole('region', { name: /^Change request: / })
  await card.getByRole('button', { name: 'Allow all GitHub Actions log hosts' }).click()
  await expect(card).toHaveCount(0)
  expect((await apiData<TaskAccessView>(request, `/tasks/${taskId}/access`)).hosts).toEqual([`${LOGS}:443`])
})

test.describe('Settings', () => {
  test.afterEach(async ({ request }) => {
    expect((await request.put('/api/sandbox', { data: DEFAULT_POLICY })).ok()).toBe(true)
  })

  test('collapses listed hosts of a family into one pattern, with Undo', async ({ page, request }) => {
    const listed = [...DEFAULT_ALLOWED_DOMAINS, ...LOG_HOSTS]
    expect((await request.put('/api/sandbox', { data: { ...DEFAULT_POLICY, allowed_domains: listed } })).ok()).toBe(
      true,
    )
    const domains = async () => (await apiData<SandboxStatus>(request, '/sandbox')).policy.allowed_domains

    await page.goto('/#settings/sandbox')
    const main = page.getByRole('main')
    const suggestions = main.getByRole('list', { name: 'Pattern suggestions' })
    await expect(suggestions).toContainText(`3 hosts match ${LOGS}:443: replace with one pattern`)
    await suggestions.getByRole('button', { name: 'Replace' }).click()
    const toast = toasts(page).filter({ hasText: `3 hosts replaced by ${LOGS}:443` })
    await expect(toast).toBeVisible()
    await expect.poll(domains).toEqual([...DEFAULT_ALLOWED_DOMAINS, `${LOGS}:443`])
    const patterns = main.getByRole('list', { name: 'Host patterns' })
    await expect(patterns).toContainText('Hosts named productionresultssa then digits, under blob.core.windows.net')
    await expect(patterns).toContainText('Anyone can create an Azure storage account')
    await expect(main.getByRole('list', { name: 'Pattern suggestions' })).toHaveCount(0)

    await (await armed(toast.getByRole('button', { name: 'Undo' }))).click()
    await expect.poll(domains).toEqual(listed)
  })
})
