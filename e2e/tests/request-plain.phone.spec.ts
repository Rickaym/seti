import { fakeGhEnv } from './support/fake-gh-env.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import {
  askedNotice,
  CHAINED,
  checkedMerge,
  flipsToJson,
  MERGE_WORDS,
  WRAPPED,
  WRAPPED_WORDS,
} from './support/request-plain.js'
import {
  addAskRule,
  archiveStarted,
  BARE_TITLE,
  LEASE_TITLE,
  MERGE,
  requestCard,
  seedLeasePr,
  SLOW_TITLE,
} from './support/request-prs.js'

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
  await expectTouchTarget(await flipsToJson(card, MERGE), 'JSON', 'both')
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
  await expectTouchTarget(await flipsToJson(chat, MERGE), 'JSON on the card', 'both')
  await expect(chat).not.toContainText('Full input')
  await expectFitsPhone(page, 'a plain request card')
  await chat.screenshot({ path: test.info().outputPath('plain-card-phone.png') })
})

test('on a phone a merge behind a timeout that an Ask rule holds takes Yes and No, with its JSON in place', async ({
  page,
  request,
}) => {
  const remove = await addAskRule(request, 'Bash(gh pr merge:*)')
  try {
    await page.goto('/#settings')
    const { task, card } = await askedNotice(page, request, WRAPPED)
    await expect(card).toContainText(WRAPPED_WORDS)
    await expectTouchTarget(card.getByRole('button', { name: `Yes: ${task.title}` }), 'Yes')
    await expectTouchTarget(card.getByRole('button', { name: `No: ${task.title}` }), 'No')
    await expect(card.getByRole('button', { name: `More answers: ${task.title}` })).toHaveCount(0)
    await card.getByRole('button', { name: 'Command' }).click()
    await flipsToJson(card, WRAPPED)
    await expectFitsPhone(page, 'a wrapped merge notification')

    await page.goto(`/#agents/${task.id}`)
    const chat = requestCard(page)
    await expect(chat.getByRole('button', { name: 'Always' })).toHaveCount(0)
    await chat.getByText('Command', { exact: true }).click()
    const toggle = await flipsToJson(chat, WRAPPED)
    await toggle.click()
    const block = chat.getByTestId('call-block').locator('div').first()
    expect(await block.evaluate((el) => getComputedStyle(el).overflowY), 'the block scrolls inside itself').toBe('auto')
    await expectFitsPhone(page, 'a wrapped merge card showing its JSON')
    await chat.screenshot({ path: test.info().outputPath('wrapped-card-json-phone.png') })
  } finally {
    await remove()
  }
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

test('on a phone a merge read back through --jq takes Yes and No when its checks pass or it has none', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const cases = [
    { number: 2136, title: LEASE_TITLE, note: 'CI passing' },
    { number: 2150, title: BARE_TITLE, note: 'No checks on this PR' },
  ]
  for (const { number, title, note } of cases) {
    const { task, card } = await askedNotice(page, request, checkedMerge(number))
    await expect(card).toContainText(`Merge acme/tool#${String(number)} by squash: ${title}`)
    await expect(card).toContainText(note)
    await expectTouchTarget(card.getByRole('button', { name: `Yes: ${task.title}` }), 'Yes')
    await expectTouchTarget(card.getByRole('button', { name: `No: ${task.title}` }), 'No')
    await expectFitsPhone(page, `a ${note} merge notification`)
    await card.screenshot({ path: test.info().outputPath(`jq-merge-${String(number)}-phone.png`) })
    await card.getByRole('button', { name: `No: ${task.title}` }).click()
    await expect(card).toBeHidden()
  }
})

test('on a phone a merge says it reads the PR, then takes Yes in place once GitHub answers', async ({
  page,
  request,
}) => {
  seedLeasePr(6000)
  await page.goto('/#settings')
  const { task, card } = await askedNotice(page, request, checkedMerge(2160))
  await expect(card).toContainText('Reading the PR...')
  await expect(card.getByRole('button', { name: `Yes: ${task.title}` })).toHaveCount(0)
  await card.screenshot({ path: test.info().outputPath('reading-phone.png') })
  const open = card.getByRole('button', { name: `Open: ${task.title}` })
  const before = { card: await card.boundingBox(), open: await open.boundingBox() }
  await expect(card).toContainText(`Merge acme/tool#2160 by squash: ${SLOW_TITLE}`, { timeout: 20_000 })
  await expect(card).toContainText('CI passing')
  await expect(card.getByRole('button', { name: `Yes: ${task.title}` })).toBeVisible()
  expect((await open.boundingBox())?.y).toBe(before.open?.y)
  expect((await card.boundingBox())?.height).toBe(before.card?.height)
  await card.screenshot({ path: test.info().outputPath('read-phone.png') })
})
