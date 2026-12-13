import type { PermissionRequest } from '@seti/shared'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { fixtureCopy, installFolder } from './support/mod-fixtures.js'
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

const READ_BY_MOD =
  'The Relay adapter mod sorts this as a send; the Relay adapter mod chose which arguments are its parts for this ' +
  "call; each part shown is the call's own"

test("a send of a server a mod's adapter reads waits with the card from the mod's reading", async ({
  page,
  request,
}) => {
  await installFolder(request, fixtureCopy(RELAY_MOD))
  const relay = addRemoteServer('relay', 'relay.example.com')
  await page.goto('/#settings')
  const { task, card } = await askedFor(page, request, relay.tool('post_message'), RELAY_NOTE)
  await expect(card).toContainText('to room-1')
  await expect(card.getByRole('button', { name: `Send: ${task.title}` })).toHaveCount(0)
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat).toContainText('to room-1')
  await expect(chat.getByTestId('plain-message')).toHaveText(RELAY_NOTE.text)
  await expect(chat.getByTestId('plain-reading')).toHaveText(READ_BY_MOD)
  await chat.screenshot({ path: test.info().outputPath('mod-read-send.png') })
  await chat.getByRole('button', { name: 'No', exact: true }).click()
  await expect(chat).toHaveCount(0)
  const asked = await apiData<PermissionRequest[]>(request, `/tasks/${task.id}/permission-requests`)
  expect(asked.map((one) => one.state)).toEqual(['denied'])
})

test('a reading that names a recipient the call does not hold shows the call as written, still held', async ({
  page,
  request,
}) => {
  await installFolder(request, fixtureCopy(RELAY_MOD))
  const relay = addRemoteServer('relay', 'relay.example.com')
  await page.goto('/#settings')
  const { task } = await askedFor(page, request, relay.tool('post_message'), ANNOUNCEMENT)
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByTestId('plain-reading')).toContainText(
    'shown as written: the mod names a recipient that is not the value of any argument of the call',
  )
  await expect(chat).not.toContainText(NAMED_ELSEWHERE)
  await expect(chat.getByRole('button', { name: 'Allow', exact: true })).toBeVisible()
  await chat.screenshot({ path: test.info().outputPath('mod-read-as-written.png') })
  await chat.getByRole('button', { name: 'Deny', exact: true }).click()
  await expect(chat).toHaveCount(0)
})

test("a mod that tries to read Slack's host or a server the user marked is refused, and its log says why", async ({
  page,
  request,
}) => {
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
  await log.screenshot({ path: test.info().outputPath('mod-adapter-refused.png') })
})

const NO = /^(No|Deny)$/

test('a card worded again after a slow reading says Updated and ignores a tap that was on its way', async ({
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
  await chat.screenshot({ path: test.info().outputPath('mod-read-updated.png') })
  await expect(chat).not.toHaveAttribute('data-settling')
  await chat.getByRole('button', { name: NO }).click()
  await expect(chat).toHaveCount(0)
})
