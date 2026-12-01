import { fakeGhEnv } from './support/fake-gh-env.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { askedNotice } from './support/request-plain.js'
import { archiveStarted, seedLeasePr } from './support/request-prs.js'

test.use({ serverEnv: { ...FAKE_CLAUDE_ENV, ...fakeGhEnv() }, failureToasts: true })

test.beforeEach(() => {
  seedLeasePr()
})

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveStarted(request)
})

/** A merge followed by a step with a substitution, which no plain words may stand for in full. */
const SCRIPTED = 'gh pr merge 2136 -R acme/tool --merge && echo "merged $(date -u +%F)" | tee -a merges.log'

test('on a phone a scripted merge names the merge, counts the rest and lists the steps that fit', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const { task, card } = await askedNotice(page, request, SCRIPTED)
  await expect(card).toContainText('Merge acme/tool#2136 by merge commit')
  await expect(card).toContainText('and 2 other steps')
  await expect(card.getByRole('button', { name: `Open: ${task.title}` })).toBeVisible()
  await expect(card.getByRole('button', { name: /^(Yes|No|Allow|Deny):/ })).toHaveCount(0)
  await card.getByRole('button', { name: 'Command' }).click()
  await expect(card.locator('code')).toContainText('$(date -u +%F)')
  await expectFitsPhone(page, 'a headline notification')
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await card.screenshot({ path: test.info().outputPath(`headline-notice-phone-${scheme}.png`) })
  }

  await page.goto(`/#agents/${task.id}`)
  const chat = page.getByRole('main').getByRole('region', { name: 'Permission request for Bash' })
  await expect(chat).toContainText('and 2 other steps')
  const steps = chat.getByRole('list', { name: 'Steps' }).getByRole('listitem')
  await expect(steps).toHaveText([
    'gh pr merge 2136 -R acme/tool --merge',
    'echo "merged $(date -u +%F)"',
    'tee -a merges.log',
  ])
  await expect(steps.first().getByLabel('Write')).toBeVisible()
  await expectFitsPhone(page, 'a headline card')
  await chat.screenshot({ path: test.info().outputPath('headline-card-phone.png') })
})
