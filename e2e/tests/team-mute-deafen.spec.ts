import type { TeamMember } from '@seti/shared'
import { openAgentSettings } from './support/agent-settings.js'
import { EA_HEADERS } from './support/env.js'
import { apiData, expect, test } from './support/fixtures.js'
import { sidebarButton } from './support/frame.js'
import { expectHint } from './support/hint.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { chatAgent, DEAFENED_HINT, expectPostRefused, MUTED_HINT } from './support/team-mute.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('the user deafens and mutes an agent apart, each with its own mark, and a muted post is refused', async ({
  page,
  request,
}) => {
  const agent = await chatAgent(request, 'Chatty builder')
  await page.goto(`/#agents/${agent.id}`)
  const settings = await openAgentSettings(page, 'Team')
  const deafen = settings.getByRole('button', { name: 'Deafen' })
  const mute = settings.getByRole('button', { name: 'Mute' })
  await expectHint(page, deafen, DEAFENED_HINT)
  await expectHint(page, mute, MUTED_HINT)

  await deafen.click()
  await expect(deafen).toHaveAttribute('aria-pressed', 'true')
  await expect(mute).toHaveAttribute('aria-pressed', 'false')
  expect(await apiData<TeamMember>(request, `/team/members/${agent.id}`)).toMatchObject({
    deafened: true,
    muted: false,
  })
  await mute.click()
  await expect(mute).toHaveAttribute('aria-pressed', 'true')
  expect(await apiData<TeamMember>(request, `/team/members/${agent.id}`)).toMatchObject({ deafened: true, muted: true })
  await page.keyboard.press('Escape')

  await sidebarButton(page, 'Group chat', { exact: true }).click()
  const chat = page.getByRole('complementary', { name: 'Group chat' })
  const hello = chat.getByTestId('team-message').filter({ hasText: agent.hello })
  await expect(hello.getByRole('img', { name: 'deafened', exact: true })).toBeVisible()
  await expect(hello.getByRole('img', { name: 'muted', exact: true })).toBeVisible()
  await expectHint(page, hello.getByRole('img', { name: 'muted', exact: true }), `${DEAFENED_HINT}\n${MUTED_HINT}`)

  const composer = chat.getByRole('combobox', { name: 'Message the group' })
  await composer.fill(`@${agent.handle}`)
  const option = chat
    .getByRole('listbox', { name: 'Mention suggestions' })
    .getByRole('option')
    .filter({ hasText: `@${agent.handle}` })
  await expect(option.getByRole('img', { name: 'deafened', exact: true })).toBeVisible()
  await expect(option.getByRole('img', { name: 'muted', exact: true })).toBeVisible()
  await composer.fill('')

  await expectPostRefused(request, agent, chat)

  const unmuted = await request.patch(`/api/team/members/${agent.id}`, { headers: EA_HEADERS, data: { muted: false } })
  expect(unmuted.ok()).toBe(true)
  await expect(hello.getByRole('img', { name: 'muted', exact: true })).toHaveCount(0)
  await expect(hello.getByRole('img', { name: 'deafened', exact: true })).toBeVisible()
})
