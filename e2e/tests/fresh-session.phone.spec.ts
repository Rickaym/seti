import type { Page } from '@playwright/test'
import { startCalm, tokenColour } from './support/calm-layout.js'
import { expect, test, unique } from './support/fixtures.js'
import { FRESH_SESSION, seedFreshSession } from './support/fresh-session.js'
import { expectFitsPhone } from './support/phone-layout.js'

const transcript = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Transcript' })

test('on a phone the note of a new session reads as a quiet line that fits the screen', async ({ page }) => {
  await startCalm(page)
  const id = await seedFreshSession(unique('Fresh phone session'))
  await page.goto(`/#agents/${id}`)
  const note = transcript(page).getByText(FRESH_SESSION.note)
  await expect(note).toBeVisible()
  await expect(note).toHaveCSS('color', await tokenColour(page, '--muted-foreground'))
  await expect(transcript(page).getByText(FRESH_SESSION.earlierReply)).toBeAttached()
  await expect(page.getByRole('region', { name: 'Turn failed' })).toHaveCount(0)
  await expectFitsPhone(page, 'the note of a new session')
})
