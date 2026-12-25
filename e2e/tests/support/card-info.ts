import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { SLACK_CHANNEL, TOOL_CALL_PROMPT } from './fake-permission.js'
import { apiData, expect, unique } from './fixtures.js'
import { SLACK_SEND } from './request-sends.js'
import { seedSlackNames } from './slack-names.js'
import { declareSlack } from './slack-server.js'

/** The info button a request card keeps its routine lines behind. */
export const cardInfoButton = (card: Locator) => card.getByRole('button', { name: 'About this request' })

/** The open info's list of routine lines, apart from the hidden copy that describes the button. */
export const openInfo = (page: Page) => page.locator('[data-slot="popover-content"]').getByTestId('card-info')

/** Opens a request card's info and returns its open list of routine lines. */
export async function openCardInfo(card: Locator): Promise<Locator> {
  await cardInfoButton(card).click()
  const info = openInfo(card.page())
  await expect(info).toBeVisible()
  return info
}

/** Closes the open info with Esc, as a keyboard user would. */
export async function closeCardInfo(card: Locator): Promise<void> {
  await card.page().keyboard.press('Escape')
  await expect(openInfo(card.page())).toHaveCount(0)
}

/** Starts an agent whose Slack send to #deploys waits on the user; returns the agent's id. */
export async function heldSlackSend(request: APIRequestContext, message: string): Promise<string> {
  await seedSlackNames({ [SLACK_CHANNEL]: 'deploys' })
  declareSlack()
  const call = { tool: SLACK_SEND, input: { channel_id: SLACK_CHANNEL, message } }
  const prompt = `Please ${TOOL_CALL_PROMPT}${JSON.stringify(call)}`
  const response = await request.post('/api/tasks', { data: { title: unique('Info sender'), prompt, sandbox: false } })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).blocked).not.toBeNull()
  return id
}
