import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { NEEDLE_TURNS, seedLongTranscript } from './chat-search.js'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { expect, unique } from './fixtures.js'

/** An idle agent whose short conversation is a prompt and a reply that says `text`. */
async function seedShortChat(title: string, text: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const at = new Date().toISOString()
  await db.idleTask(id, title, paths.checkout, at)
  await db.message(id, 'prompt', JSON.stringify({ text: 'What is the plan?' }), at)
  const reply = {
    type: 'assistant',
    parent_tool_use_id: null,
    session_id: 'short-session',
    uuid: randomUUID(),
    message: {
      id: `msg_${randomUUID()}`,
      type: 'message',
      role: 'assistant',
      model: 'claude',
      content: [{ type: 'text', text }],
    },
  }
  await db.message(id, 'sdk', JSON.stringify(reply), at)
  await db.close()
  return id
}

export interface TwoAgents {
  needle: string
  other: string
  far: { id: string; title: string }
  near: { id: string; title: string }
}

/** A long transcript whose needle sits far back, and a short one with another phrase. */
export async function seedTwoAgents(): Promise<TwoAgents> {
  const needle = unique('quillwort')
  const other = unique('marigold')
  const far = { id: '', title: unique('Far search') }
  const near = { id: '', title: unique('Near search') }
  far.id = await seedLongTranscript(far.title, needle)
  near.id = await seedShortChat(near.title, `The ${other} rollout is planned for Friday.`)
  return { needle, other, far, near }
}

/** The reply of the oldest turn holding the needle, far back in the long transcript. */
const oldestNeedleReply = (needle: string) => `Reply ${String(NEEDLE_TURNS[2])} found the ${needle} here`

export const palette = (page: Page) => page.getByRole('dialog', { name: 'Search Seti' })
export const paletteInput = (page: Page) => palette(page).getByRole('combobox')

/** Checks that the agent opened with find on the oldest needle message, in view. */
export async function expectFoundFarBack(page: Page, seeded: TwoAgents): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`#agents/${seeded.far.id}$`))
  await expect(page.getByTestId('chat-find')).toBeVisible()
  await expect(page.getByTestId('chat-find-input')).toHaveValue(seeded.needle)
  const current = page.locator('[data-find-current]')
  await expect(current).toContainText(oldestNeedleReply(seeded.needle))
  await expect(current).toBeInViewport()
}

/** An agent whose reply has bold, code and a link around a unique word, and that word. */
export async function seedMarkdownChat(): Promise<{ word: string; title: string }> {
  const word = unique('larkspur')
  const title = unique('Markdown search')
  await seedShortChat(
    title,
    `**Shipped** the ${word} fix with \`pnpm check ${word}\` green, see [the PR](https://example.com/pull/7)`,
  )
  return { word, title }
}

/** A hit's snippet drawn: bold and code shown, the word marked in both, no Markdown marks left. */
export async function expectSnippetDrawn(hit: Locator, word: string): Promise<void> {
  const part = word.split('-')[0] ?? word
  await expect(hit.locator('strong')).toHaveText('Shipped')
  await expect(hit.locator('code')).toContainText('pnpm check')
  await expect(hit.locator('code mark')).toContainText(part)
  await expect(hit.locator(':not(code) > mark').first()).toContainText(part)
  await expect(hit).toContainText('see the PR')
  expect(await hit.innerText()).not.toMatch(/\*|`|\]\(/)
}
