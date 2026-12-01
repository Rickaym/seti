import { fakeGhEnv } from './support/fake-gh-env.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { askedNotice, CHAINED, MERGE_WORDS } from './support/request-plain.js'
import { archiveStarted, MERGE, requestCard, seedLeasePr } from './support/request-prs.js'

test.use({ serverEnv: { ...FAKE_CLAUDE_ENV, ...fakeGhEnv() }, failureToasts: true })

test.beforeEach(() => {
  seedLeasePr()
})

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveStarted(request)
})

test('on a phone a merge reads in plain words with Yes and No that fit, the command one tap away', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const { task, card } = await askedNotice(page, request)
  await expect(card).toContainText(MERGE_WORDS)
  const yes = card.getByRole('button', { name: `Yes: ${task.title}` })
  await expectTouchTarget(yes, 'Yes')
  await expectTouchTarget(card.getByRole('button', { name: `No: ${task.title}` }), 'No')
  await card.getByRole('button', { name: 'Command' }).click()
  await expect(card.locator('code')).toHaveText(`Bash: ${MERGE}`)
  await expectFitsPhone(page, 'a plain request notification')
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await card.screenshot({ path: test.info().outputPath(`plain-notice-phone-${scheme}.png`) })
  }

  await page.goto(`/#agents/${task.id}`)
  const chat = requestCard(page)
  await expect(chat).toContainText(MERGE_WORDS)
  await expectTouchTarget(chat.getByRole('button', { name: 'Yes', exact: true }), 'Yes on the card')
  await chat.getByText('Command', { exact: true }).click()
  await expect(chat.locator('code')).toHaveText(MERGE)
  await expectFitsPhone(page, 'a plain request card')
  await chat.screenshot({ path: test.info().outputPath('plain-card-phone.png') })
})

test('on a phone a chained line names only its merge, counts the rest and gets only Open', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const { task, card } = await askedNotice(page, request, CHAINED)
  await expect(card).toContainText('and 2 other steps')
  await expect(card.getByRole('button', { name: `Open: ${task.title}` })).toBeVisible()
  await expect(card.getByRole('button', { name: /^(Yes|No|Allow|Deny):/ })).toHaveCount(0)
  await expectFitsPhone(page, 'a chained request notification')
})
