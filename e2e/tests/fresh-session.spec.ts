import type { Page } from '@playwright/test'
import { startCalm, tokenColour } from './support/calm-layout.js'
import { expect, test, unique } from './support/fixtures.js'
import { FRESH_SESSION, seedFreshSession } from './support/fresh-session.js'

const transcript = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Transcript' })

test('a session the runtime no longer had leaves one quiet note between the old and new conversation', async ({
  page,
}) => {
  await startCalm(page)
  const id = await seedFreshSession(unique('Fresh session'))
  await page.goto(`/#agents/${id}`)
  const note = transcript(page).getByText(FRESH_SESSION.note)
  await expect(note).toBeVisible()
  await expect(note).toHaveCount(1)
  await expect(note).toHaveCSS('color', await tokenColour(page, '--muted-foreground'))
  await expect(note).not.toHaveCSS('color', await tokenColour(page, '--destructive'))

  await expect(transcript(page).getByText(FRESH_SESSION.earlierReply)).toBeVisible()
  await expect(transcript(page).getByText(FRESH_SESSION.reply)).toBeVisible()
  const order = [FRESH_SESSION.earlierReply, FRESH_SESSION.note, FRESH_SESSION.reply]
  const places = async () =>
    transcript(page).evaluate((el, texts) => texts.map((text) => el.textContent.indexOf(text)), order)
  await expect.poll(async () => places().then(([a = -1, b = -1, c = -1]) => a >= 0 && a < b && b < c)).toBe(true)
  await expect(page.getByRole('region', { name: 'Turn failed' })).toHaveCount(0)
})
