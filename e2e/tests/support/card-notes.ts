import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.js'

/** The notes an empty SSH page and an empty Sign-in page show, each in its own card. */
export async function emptyCardNotes(page: Page): Promise<void> {
  const main = page.getByRole('main')
  await page.goto('/#settings/ssh')
  const keys = main.getByRole('region', { name: 'SSH keys' }).getByText('No keys yet.')
  await expect(keys).toBeVisible()
  const first = await noteStyle(keys)
  await page.goto('/#settings/signin')
  const browsers = main.getByText('No browser is signed in with a passkey.')
  await expect(browsers).toBeVisible()
  expect(await noteStyle(browsers)).toEqual(first)
}

/** What makes two notes look alike: their padding, type size and colour. */
async function noteStyle(note: Locator): Promise<string> {
  return note.evaluate((el) => {
    const style = getComputedStyle(el)
    return [style.padding, style.fontSize, style.color].join(' | ')
  })
}
