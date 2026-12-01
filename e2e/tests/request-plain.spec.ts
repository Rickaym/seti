import { fakeGhEnv } from './support/fake-gh-env.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { askedNotice, CHAINED, MERGE_WORDS } from './support/request-plain.js'
import { archiveStarted, MERGE, requestCard, seedLeasePr } from './support/request-prs.js'

test.use({ serverEnv: { ...FAKE_CLAUDE_ENV, ...fakeGhEnv() }, failureToasts: true })

test.beforeEach(() => {
  seedLeasePr()
})

test.afterEach(async ({ request }) => {
  await archiveStarted(request)
})

test('a merge reads as its repository, number and title, with Yes and No and the command under Command', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const { task, card } = await askedNotice(page, request)
  await expect(card).toContainText(MERGE_WORDS)
  await expect(card).toContainText('CI passing')
  await expect(card.getByRole('button', { name: `No: ${task.title}` })).toBeVisible()
  await expect(card).not.toContainText(MERGE)
  await card.getByRole('button', { name: 'Command' }).click()
  await expect(card.locator('code')).toHaveText(`Bash: ${MERGE}`)
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await card.screenshot({ path: test.info().outputPath(`plain-notice-desktop-${scheme}.png`) })
  }

  await page.goto(`/#agents/${task.id}`)
  const chat = requestCard(page)
  await expect(chat).toContainText(MERGE_WORDS)
  await expect(chat.getByRole('button', { name: 'Yes', exact: true })).toBeVisible()
  await expect(chat.getByRole('button', { name: 'No', exact: true })).toBeVisible()
  await expect(chat.locator('code')).toBeHidden()
  await chat.getByText('Command', { exact: true }).click()
  await expect(chat.locator('code')).toHaveText(MERGE)
  await chat.screenshot({ path: test.info().outputPath('plain-card-desktop.png') })

  await page.goto('/#settings')
  const yes = card.getByRole('button', { name: `Yes: ${task.title}` })
  await expect(yes).toHaveAttribute('aria-disabled', 'false')
  await yes.click()
  await expect(card.getByRole('status')).toHaveText('Allowed')
})

test('a merge chained to a command it cannot account for shows as written, with only Open', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const { task, card } = await askedNotice(page, request, CHAINED)
  await expect(card).toContainText('Bash: gh pr merge 2136')
  await expect(card.getByRole('button', { name: `Open: ${task.title}` })).toBeVisible()
  await expect(card.getByRole('button', { name: /^(Yes|No|Allow|Deny):/ })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Command' })).toHaveCount(0)
  await card.screenshot({ path: test.info().outputPath('chained-notice-desktop.png') })
})
