import type { TeamMember } from '@seti/shared'
import { openAgentSettings } from './support/agent-settings.js'
import { apiData, expect, test } from './support/fixtures.js'
import { fromMore } from './support/frame.js'
import { holdDown, openHint } from './support/hint.js'
import { expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { chatAgent, DEAFENED_HINT, expectPostRefused, MUTED_HINT } from './support/team-mute.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('a phone deafens and mutes an agent with two toggles, and the chat sheet shows two marks', async ({
  page,
  request,
}) => {
  const agent = await chatAgent(request, 'Phone chatty')
  await page.goto(`/#agents/${agent.id}`)
  const settings = await openAgentSettings(page, 'Team')
  const deafen = settings.getByRole('button', { name: 'Deafen' })
  const mute = settings.getByRole('button', { name: 'Mute' })
  await expectTouchTarget(deafen)
  await expectTouchTarget(mute)
  await holdDown(page, mute)
  await expect(openHint(page)).toHaveText(MUTED_HINT)

  await deafen.tap()
  await expect(deafen).toHaveAttribute('aria-pressed', 'true')
  await mute.tap()
  await expect(mute).toHaveAttribute('aria-pressed', 'true')
  expect(await apiData<TeamMember>(request, `/team/members/${agent.id}`)).toMatchObject({ deafened: true, muted: true })
  await page.keyboard.press('Escape')

  await page.goto('/#agents')
  await (await fromMore(page, 'Group chat')).tap()
  const sheet = page.getByRole('dialog', { name: 'Group chat' })
  const hello = sheet.getByTestId('team-message').filter({ hasText: agent.hello })
  const deafMark = hello.getByRole('img', { name: 'deafened', exact: true })
  await expect(deafMark).toBeVisible()
  await expect(hello.getByRole('img', { name: 'muted', exact: true })).toBeVisible()
  await holdDown(page, deafMark)
  await expect(openHint(page)).toContainText(DEAFENED_HINT)
  await expect(openHint(page)).toContainText(MUTED_HINT)

  await expectPostRefused(request, agent, sheet)
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll).toBe(0)
})
