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

  const before = transcript(page).getByText(FRESH_SESSION.earlierReply)
  const after = transcript(page).getByText(FRESH_SESSION.reply)
  await expect(before).toBeVisible()
  await expect(after).toBeVisible()
  const [earlier, line, reply] = await Promise.all([before.boundingBox(), note.boundingBox(), after.boundingBox()])
  expect(earlier?.y ?? Infinity).toBeLessThan(line?.y ?? 0)
  expect(line?.y ?? Infinity).toBeLessThan(reply?.y ?? 0)
  await expect(page.getByRole('region', { name: 'Turn failed' })).toHaveCount(0)
})
