import type { PermissionRequest } from '@seti/shared'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { fixtureCopy, installFolder } from './support/mod-fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import {
  addRemoteServer,
  ANNOUNCEMENT,
  archiveStarted,
  cleanUpRelay,
  NAMED_ELSEWHERE,
  OVERREACH_MOD,
  REFUSALS,
  RELAY_MOD,
  RELAY_NOTE,
  SLOW_NOTE,
  startIdleAgent,
  askToCall,
  tapWhenUpdated,
  treatAsSlack,
} from './support/relay-server.js'
import { archiveSenders, askedFor, sendCard } from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
  await archiveStarted(request)
  await cleanUpRelay(request)
})

test('on a phone a mod-read send waits with its card, and a reading the call does not hold shows as written', async ({
  page,
  request,
}) => {
  await installFolder(request, fixtureCopy(RELAY_MOD))
  const relay = addRemoteServer('relay', 'relay.example.com')
  await page.goto('/#settings')
  const { task } = await askedFor(page, request, relay.tool('post_message'), RELAY_NOTE)
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat).toContainText('to room-1')
  await expect(chat.getByTestId('plain-message')).toHaveText(RELAY_NOTE.text)
  await expectTouchTarget(chat.getByRole('button', { name: 'Send', exact: true }))
  await expectFitsPhone(page, 'a send card from a mod reading')
  await chat.getByRole('button', { name: 'No', exact: true }).click()
  await expect(chat).toHaveCount(0)

  const second = await askedFor(page, request, relay.tool('post_message'), ANNOUNCEMENT)
  await page.goto(`/#agents/${second.task.id}`)
  const written = sendCard(page)
  await expect(written.getByTestId('plain-reading')).toContainText('shown as written')
  await expect(written).not.toContainText(NAMED_ELSEWHERE)
  await expectTouchTarget(written.getByRole('button', { name: 'Deny', exact: true }))
  await written.getByRole('button', { name: 'Deny', exact: true }).click()
  await expect(written).toHaveCount(0)
})

test('on a phone the log of a mod refused a messaging adapter says why', async ({ page, request }) => {
  const marked = addRemoteServer('marked', 'marked.example.com')
  await treatAsSlack(request, marked)
  await installFolder(request, fixtureCopy(OVERREACH_MOD))
  await page.goto(`/#settings/mods/${OVERREACH_MOD}`)
  const main = page.getByRole('main')
  await main.getByRole('tab', { name: 'Versions' }).click()
  await main.getByRole('button', { name: 'Log' }).click()
  const log = main.getByRole('list', { name: 'Log' })
  for (const line of REFUSALS) {
    await expect(log).toContainText(line)
  }
  await expectFitsPhone(page, "a refused mod's log")
})

const NO = /^(No|Deny)$/

test('on a phone a card worded again after a slow reading says Updated and ignores a tap on its way', async ({
  page,
  request,
}) => {
  await installFolder(request, fixtureCopy(RELAY_MOD))
  const relay = addRemoteServer('relay', 'relay.example.com')
  await tapWhenUpdated(page)
  const id = await startIdleAgent(request)
  await page.goto(`/#agents/${id}`)
  await expect(page.getByRole('main').getByText('Say hello')).toBeVisible()
  const note = { ...SLOW_NOTE, text: unique(SLOW_NOTE.text) }
  await askToCall(request, id, relay.tool('post_message'), note)
  const chat = sendCard(page)
  await expect(chat.getByTestId('plain-reading')).toContainText('has not read it yet', { timeout: 15_000 })
  await expect(chat.getByTestId('request-updated')).toHaveText('Updated', { timeout: 15_000 })
  await expect(page.locator('html')).toHaveAttribute('data-updated-tap', /^(No|Deny) settling$/)
  await expect(chat.getByTestId('plain-message')).toHaveText(note.text)
  const asked = await apiData<PermissionRequest[]>(request, `/tasks/${id}/permission-requests`)
  expect(asked.map((one) => one.state)).toEqual(['pending'])
  await expectTouchTarget(chat.getByRole('button', { name: NO }))
  await expectFitsPhone(page, 'a request card worded again')
  await expect(chat).not.toHaveAttribute('data-settling')
  await chat.getByRole('button', { name: NO }).click()
  await expect(chat).toHaveCount(0)
})
