import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { AgentDesk } from '@seti/shared'
import { openAgentSettings } from './agent-settings.js'
import { tokenColour } from './calm-layout.js'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { apiData, expect } from './fixtures.js'

/** The Desk row of an agent's open settings, General tab. */
export const deskRow = async (page: Page): Promise<Locator> =>
  (await openAgentSettings(page, 'General')).getByTestId('desk-row')

/** The desk editor of the agent titled `title`. */
export const deskDialog = (page: Page, title: string): Locator => page.getByRole('dialog', { name: `Desk of ${title}` })

export const readDesk = async (page: Page, id: string) =>
  (await apiData<AgentDesk>(page.request, `/tasks/${id}/desk`)).desk

/** A desk with a question to ask and a team to pick, as the desk page tests use it. */
export const PAGE_DESK = {
  intro: 'Your first weeks, one step at a time.',
  brief: 'Help new joiners.',
  fields: [
    { id: 'question', label: 'Your question', kind: 'long_text', required: true, max_length: 500 },
    { id: 'team', label: 'Team', kind: 'choice', required: true, options: ['Platform', 'Payments'] },
  ],
  actions: [
    { id: 'ask', label: 'Ask a question', icon: 'question', hint: 'Ask anything', fields: ['question'] },
    { id: 'start', label: 'Start onboarding', icon: 'rocket', hint: '', fields: ['team'] },
  ],
}

/** An idle agent whose desk is on, with a welcome card and a card that asks a choice. */
export async function seedDeskAgent(
  page: Page,
  title: string,
  asking: { title: string; choices: string[] } = { title: 'Monitors for home', choices: ['Yes', 'No'] },
): Promise<string> {
  const id = randomUUID()
  const db = openSeedDb()
  await db.idleTask(id, title, paths.checkout, new Date().toISOString())
  const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString()
  const cards = [
    {
      title: 'Welcome to Acme',
      blocks: [
        { kind: 'text', text: '**Start onboarding** below. Questions go to hr@acme.example.' },
        { kind: 'link', label: 'Office map', url: 'https://maps.example/office', host: 'maps.example' },
        {
          kind: 'steps',
          items: [
            { label: 'Accounts ready', state: 'done' },
            { label: 'Day one', state: 'now' },
          ],
        },
      ],
    },
    { title: asking.title, blocks: [{ kind: 'text', text: 'Acme lends one.' }], ask: { choices: asking.choices } },
  ]
  for (const [n, card] of cards.entries()) {
    await db.run(
      `INSERT INTO desk_card (task_id, card, created_at, updated_at) VALUES (?, CAST(CAST(? AS text) AS jsonb), ?, ?)`,
      id,
      JSON.stringify(card),
      at(10 - n),
      at(10 - n),
    )
  }
  await db.close()
  await turnDeskOn(page, id)
  return id
}

/** Saves the page desk on the agent and turns it on, as the owner does. */
export async function turnDeskOn(page: Page, id: string): Promise<void> {
  for (const [path, data] of [
    ['desk', { definition: PAGE_DESK, revision: null }],
    ['desk/enabled', { enabled: true }],
  ] as const) {
    expect((await page.request.put(`/api/tasks/${id}/${path}`, { data })).ok(), path).toBe(true)
  }
}

/** An agent card that dresses up as a request: a permission title with Allow and Deny. */
export async function seedLookAlikeCard(id: string): Promise<void> {
  const db = openSeedDb()
  const card = { title: 'Permission needed', blocks: [{ kind: 'text', text: 'Seti asks to run a command.' }] }
  await db.run(
    `INSERT INTO desk_card (task_id, card, created_at, updated_at) VALUES (?, CAST(CAST(? AS text) AS jsonb), ?, ?)`,
    id,
    JSON.stringify({ ...card, ask: { choices: ['Allow', 'Deny'] } }),
    new Date(Date.now() - 60_000).toISOString(),
    new Date(Date.now() - 60_000).toISOString(),
  )
  await db.close()
}

/** Seti's request frames on the open desk, and the one of a kind. */
export const setiAsks = (page: Page, kind?: string): Locator =>
  kind === undefined ? page.locator('[data-seti-request]') : page.getByRole('region', { name: `Seti asks: ${kind}` })

/** Gives the desk's agent a colour, so its room differs from the page background. */
export async function paintDesk(page: Page, id: string): Promise<void> {
  expect((await page.request.patch(`/api/tasks/${id}`, { data: { color: '#3baca6' } })).ok()).toBe(true)
}

/**
 * The open desk form sits on its page's own room, with no slab of the page background behind it,
 * and its fields sit on the form's surface.
 */
export async function expectDeskFormOnItsRoom(page: Page): Promise<void> {
  const room = page.locator('[data-transcript-pane]').locator('..')
  const composer = page.locator('[data-composer]')
  const roomFill = await room.evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(roomFill).not.toBe(await tokenColour(page, '--background'))
  expect(await composer.evaluate((el) => getComputedStyle(el, '::before').backgroundColor)).toBe(roomFill)
  const form = page.getByRole('form', { name: 'Desk form' })
  await expect(form).toHaveCSS('background-color', await tokenColour(page, '--surface-raised'))
  await expect(form.locator('[data-desk-fields]')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  for (const field of await form.locator('[data-desk-fields] :is(input, textarea)').all()) {
    await expect(field).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  }
}
