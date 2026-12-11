import type { APIRequestContext, Page } from '@playwright/test'
import type { Envelope, Task, TeamMember } from '@seti/shared'
import { awayWhile, briefToast, waitingBrief } from './attention.js'
import { apiData, expect, toasts, unique } from './fixtures.js'
import { showNotices } from './request-notices.js'
import { startIdleAgent } from './terminal.js'

/** The brief reaches the page at its next poll of attention, at most ten seconds on. */
const BRIEF_MS = 15_000

interface Agent {
  id: string
  title: string
  handle: string
}

/** Two idle agents with group chat handles: one the user writes to, one a group chat post wakes. */
async function twoAgents(request: APIRequestContext): Promise<[Agent, Agent]> {
  const agents: Agent[] = []
  for (const name of ['Own turn', 'Woken turn']) {
    const title = unique(name)
    const id = await startIdleAgent(request, title)
    const handle = title.toLowerCase().replaceAll(' ', '-')
    const member = await request.patch(`/api/team/members/${id}`, { data: { handle } })
    expect(member.ok(), await member.text()).toBe(true)
    expect(((await member.json()) as Envelope<TeamMember>).data.handle).toBe(handle)
    agents.push({ id, title, handle })
  }
  const [own, woken] = agents
  if (own === undefined || woken === undefined) {
    throw new Error('two agents were not made')
  }
  return [own, woken]
}

async function turnEnded(request: APIRequestContext, id: string, before: string): Promise<Task> {
  await expect
    .poll(async () => {
      const task = await apiData<Task>(request, `/tasks/${id}`)
      return task.status === 'idle' && task.updated_at !== before
    })
    .toBe(true)
  return apiData<Task>(request, `/tasks/${id}`)
}

/** The user writes to the agent and its turn ends: a turn the user started. */
async function userWrites(request: APIRequestContext, agent: Agent): Promise<void> {
  const before = (await apiData<Task>(request, `/tasks/${agent.id}`)).updated_at
  const sent = await request.post(`/api/tasks/${agent.id}/messages`, { data: { prompt: 'Say hello again' } })
  expect(sent.ok(), 'POST messages').toBe(true)
  expect((await turnEnded(request, agent.id, before)).turn_origin).toBe('user')
}

/** A group chat post mentions the agent and the turn it starts ends: not a turn of the user's. */
async function groupChatMentions(request: APIRequestContext, agent: Agent): Promise<void> {
  const before = (await apiData<Task>(request, `/tasks/${agent.id}`)).updated_at
  const posted = await request.post('/api/team/messages', { data: { text: `@${agent.handle} the deploy went out` } })
  expect(posted.ok(), await posted.text()).toBe(true)
  expect((await turnEnded(request, agent.id, before)).turn_origin).toBe('updates')
}

/** A turn a group chat mention started ends without a Finished notice; the user's own does. */
export async function toastOnlyForOwnTurn(page: Page, request: APIRequestContext): Promise<string[]> {
  const [own, woken] = await twoAgents(request)
  await page.goto('/#context')
  await expect(page.getByRole('main')).toBeVisible()
  await groupChatMentions(request, woken)
  await userWrites(request, own)
  const turnNotices = toasts(page).filter({ hasNot: briefToast(page) })
  const finished = turnNotices.filter({ hasText: own.title })
  await expect(finished).toBeVisible()
  await expect(finished).toContainText('Finished')
  await expect(turnNotices.filter({ hasText: woken.title })).toHaveCount(0)
  return [own.id, woken.id]
}

/**
 * While the page is away, a group chat mention wakes one agent and the user's own turn of the
 * other ends; back, the brief counts and lists only the user's.
 */
export async function briefOnlyForOwnTurn(page: Page, request: APIRequestContext, phone = false): Promise<string[]> {
  const [own, woken] = await twoAgents(request)
  await page.goto(phone ? '/#agents' : '/#context')
  await expect(page.getByRole('main')).toBeVisible()
  await awayWhile(page, async () => {
    await groupChatMentions(request, woken)
    await userWrites(request, own)
  })
  const brief = briefToast(page)
  if (phone) {
    await expect(page.locator('[data-notice-bar]')).toBeVisible({ timeout: BRIEF_MS })
    await showNotices(page)
  } else {
    await expect(brief).toBeVisible({ timeout: BRIEF_MS })
  }
  await expect(brief).toContainText(/one agent finished/i)
  await expect(brief.getByRole('button').filter({ hasText: own.title })).toBeVisible()
  await expect(brief.getByRole('button').filter({ hasText: woken.title })).toHaveCount(0)
  await toasts(page).filter({ has: brief }).getByRole('button', { name: 'Dismiss' }).click()
  await expect.poll(async () => waitingBrief(request)).toBeNull()
  return [own.id, woken.id]
}
