import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { SetiInput, TeamInput } from '@seti/shared'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { expect } from './fixtures.js'

/** The last line of each long message, which shows only once the message is opened. */
export const TAILS = {
  brief: 'Leave the release notes to the docs agent.',
  team: 'Ping me once the migration has a dry run.',
  seti: 'The cormorant token expires at midnight.',
  own: 'That is all from me for today.',
}

const lines = (count: number, tail: string) =>
  [...Array.from({ length: count }, (_, i) => `Point ${String(i + 1)} of the plan, in a full sentence.`), tail].join(
    '\n',
  )

const LONG_TEAM = [
  'Here is where the import stands:',
  '',
  '- the parser reads every row',
  '- the writer batches by 500',
  '- the retry loop never backs off',
  '',
  '```',
  'for attempt in range(5):',
  '    send()',
  '```',
  '',
  TAILS.team,
].join('\n')

/** A message that opens with a block taller than two lines: code, then a table. */
const BLOCK_TEAM = [
  '```',
  ...Array.from({ length: 14 }, (_, i) => `step_${String(i + 1)}()`),
  '```',
  '',
  '| Shard | State |',
  '| --- | --- |',
  ...Array.from({ length: 8 }, (_, i) => `| ${String(i + 1)} | waiting |`),
  '',
  'Blocks first, then this line.',
].join('\n')

/** An idle agent whose chat holds long and short messages from other parties, and its own. */
export async function seedFoldedChat(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const at = (n: number) => new Date(Date.now() - (10 - n) * 1000).toISOString()
  await db.idleTask(id, title, paths.checkout, at(0))
  await db.message(id, 'prompt', JSON.stringify({ text: lines(8, TAILS.brief), from: 'the EA' }), at(1))
  const team: TeamInput = {
    source: 'team',
    kind: 'mention',
    subject: 'courier',
    title: '',
    body: LONG_TEAM,
    url: null,
    message_id: 1,
  }
  await db.message(id, 'input', JSON.stringify(team), at(2))
  const short: TeamInput = { ...team, body: 'Thanks, all good.', message_id: 2 }
  await db.message(id, 'input', JSON.stringify(short), at(3))
  const blocks: TeamInput = { ...team, body: BLOCK_TEAM, message_id: 3 }
  await db.message(id, 'input', JSON.stringify(blocks), at(3))
  const seti: SetiInput = {
    source: 'seti',
    kind: 'allowed',
    subject: 'access',
    title: 'Access allowed',
    body: lines(6, TAILS.seti),
    url: null,
    request_id: 'r1',
  }
  await db.message(id, 'input', JSON.stringify(seti), at(4))
  await db.message(id, 'prompt', JSON.stringify({ text: lines(8, TAILS.own) }), at(5))
  await db.close()
  return id
}

export const transcriptOf = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Transcript' })

/** The update box whose text holds `text`. */
export const entryWith = (page: Page, text: string): Locator =>
  transcriptOf(page).locator('[data-kind="input"]').filter({ hasText: text })

/** How many lines of the message show, and whether text runs past them. */
async function shownLines(entry: Locator): Promise<{ lines: number; cut: boolean }> {
  return entry.locator('[aria-controls]').evaluate((button) => {
    const body = document.getElementById(button.getAttribute('aria-controls') ?? '')
    if (body === null) {
      return { lines: 0, cut: false }
    }
    const line = Number.parseFloat(getComputedStyle(body).lineHeight)
    return { lines: Math.round(body.clientHeight / line), cut: body.scrollHeight > body.clientHeight + 1 }
  })
}

/** The message is cut to two lines of text, with Show more under it, once any fold glide ends. */
export async function expectFolded(entry: Locator): Promise<void> {
  await expect(entry.getByRole('button', { name: 'Show more' })).toHaveAttribute('aria-expanded', 'false')
  const folded = async () => {
    const shown = await shownLines(entry)
    return shown.cut && shown.lines <= 4
  }
  await expect.poll(folded, { message: 'two lines show, with room for spacing, and text runs past' }).toBe(true)
}

/** The whole message shows, once the glide that opens it ends. */
export async function expectOpened(entry: Locator): Promise<void> {
  await expect.poll(async () => (await shownLines(entry)).cut, { message: 'the whole text shows' }).toBe(false)
}
