import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { openSeedDb } from './db.js'
import { paths } from './env.js'

const SESSION = 'code-wrap-session'

const path = `/srv/builds/${'release-candidate-artifacts/'.repeat(6)}orders-api.tar.gz`

/** A long command on one line, over 300 characters, with a path that has no space to break at. */
export const ONE_LINE = `curl --fail --silent --show-error --retry 3 https://downloads.example.com${path} --output ${path} && sha256sum --check ${path}.sha256`

/** Two lines of real code, the second longer than any column, which must keep its alignment. */
export const TWO_LINES = `const total = orders.reduce((sum, order) => sum + order.amount, 0)\nexport const report = ${'buildReportSection(total, orders, '.repeat(6)}null${')'.repeat(6)}`

/** An inline token with no space to break at, longer than a phone is wide. */
export const INLINE_TOKEN = `sha256-${'0f1e2d3c4b5a'.repeat(12)}`

const reply = [
  'Run this:',
  '',
  '```sh',
  ONE_LINE,
  '```',
  '',
  'The helper reads:',
  '',
  '```ts',
  TWO_LINES,
  '```',
  '',
  `The checksum is \`${INLINE_TOKEN}\` for this build.`,
].join('\n')

const assistant = (text: string) => ({
  type: 'assistant',
  message: { id: randomUUID(), type: 'message', role: 'assistant', model: 'claude', content: [{ type: 'text', text }] },
  parent_tool_use_id: null,
  session_id: SESSION,
  uuid: randomUUID(),
})

/** An idle agent whose reply holds a long one-line block, a two-line block and a long token. */
export async function seedCodeWrap(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const start = Date.now() - 10 * 60_000
  await db.idleTask(id, title, paths.checkout, new Date(start).toISOString())
  await db.message(id, 'prompt', JSON.stringify({ text: 'How do I fetch the build?' }), new Date(start).toISOString())
  await db.message(id, 'sdk', JSON.stringify(assistant(reply)), new Date(start + 2000).toISOString())
  await db.close()
  return id
}

/** The code block holding the given text. */
export const blockWith = (page: Page, text: string): Locator =>
  page.getByRole('region', { name: 'Transcript' }).locator('.group\\/code', { hasText: text.slice(0, 40) })

/** How far an element's content runs past its box sideways, in CSS pixels. */
export const overflowOf = async (locator: Locator): Promise<number> =>
  locator.evaluate((el) => el.scrollWidth - el.clientWidth)

/** How far the block's text reaches past its Copy code button's left edge; zero or less is clear. */
export const textUnderCopy = async (block: Locator): Promise<number> =>
  block.evaluate((el) => {
    const code = el.querySelector('pre code')
    const button = el.querySelector('button')
    if (code === null || button === null) {
      return Number.POSITIVE_INFINITY
    }
    const right = Math.max(...[...code.getClientRects()].map((rect) => rect.right))
    return right - button.getBoundingClientRect().left
  })
