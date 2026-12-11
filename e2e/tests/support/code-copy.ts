import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { expect } from './fixtures.js'

const SESSION = 'code-copy-session'

const fence = (code: string) => `\`\`\`sh\n${code}\n\`\`\``

/** Replies whose code block sits at each place in the reply, each with its own code. */
export const PLACES = {
  only: { code: 'pnpm build --filter only', text: fence('pnpm build --filter only') },
  first: {
    code: 'pnpm test --filter first',
    text: `${fence('pnpm test --filter first')}\n\nThat runs the first suite.`,
  },
  last: { code: 'pnpm lint --filter last', text: `Run the linter last:\n\n${fence('pnpm lint --filter last')}` },
  middle: {
    code: 'pnpm e2e --filter middle',
    text: `Build first.\n\n${fence('pnpm e2e --filter middle')}\n\nThen read the report.`,
  },
} as const

export type Place = keyof typeof PLACES

const assistant = (text: string) => ({
  type: 'assistant',
  message: { id: randomUUID(), type: 'message', role: 'assistant', model: 'claude', content: [{ type: 'text', text }] },
  parent_tool_use_id: null,
  session_id: SESSION,
  uuid: randomUUID(),
})

/** An idle agent with one reply per place a code block can sit. */
export async function seedCodeCopy(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const start = Date.now() - 10 * 60_000
  await db.idleTask(id, title, paths.checkout, new Date(start).toISOString())
  await db.message(id, 'prompt', JSON.stringify({ text: 'Which commands?' }), new Date(start).toISOString())
  for (const [index, place] of Object.values(PLACES).entries()) {
    const at = new Date(start + (index + 1) * 2000).toISOString()
    await db.message(id, 'sdk', JSON.stringify(assistant(place.text)), at)
  }
  await db.close()
  return id
}

/** The code block holding the given code. */
export const codeBlock = (page: Page, code: string): Locator =>
  page.getByRole('region', { name: 'Transcript' }).locator('.group\\/code', { hasText: code })

/** Taps or clicks where the block's Copy code shows, as a person would, whatever is on top. */
export async function pressCopyCode(page: Page, block: Locator, touch: boolean): Promise<void> {
  const copy = block.getByRole('button', { name: 'Copy code' })
  if (!touch) {
    await block.hover()
  }
  await expect(copy).toBeVisible()
  const box = await copy.boundingBox()
  expect(box, 'the Copy code button is laid out').not.toBeNull()
  const { x = 0, y = 0, width = 0, height = 0 } = box ?? {}
  if (touch) {
    await page.touchscreen.tap(x + width / 2, y + height / 2)
  } else {
    await page.mouse.click(x + width / 2, y + height / 2)
  }
}

export const clipboard = async (page: Page): Promise<string> =>
  page.evaluate(async () => navigator.clipboard.readText())

/** An agent in the group chat whose one message opens with a code block. */
export async function seedTeamCode(title: string, handle: string): Promise<void> {
  const db = openSeedDb()
  const id = randomUUID()
  const at = new Date().toISOString()
  await db.idleTask(id, title, paths.checkout, at)
  await db.run(`INSERT INTO team_member (task_id, handle, muted, updated_at) VALUES (?, ?, 0, ?)`, id, handle, at)
  await db.run(
    `INSERT INTO team_message (author_kind, author_task_id, author_handle, text, mentions, created_at)
     VALUES ('task', ?, ?, ?, '[]', ?)`,
    id,
    handle,
    PLACES.first.text,
    at,
  )
  await db.close()
}
