import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.js'
import { expectTouchTarget } from './phone-layout.js'
import { settled } from './reach-check.js'

/** The open list of a themed select, which renders outside the trigger's subtree. */
export const listOf = (page: Page): Locator => page.getByRole('listbox')

/** Opens a themed select and returns its list. */
export async function openList(picker: Locator): Promise<Locator> {
  await picker.click()
  const list = listOf(picker.page())
  await expect(list).toBeVisible()
  await settled(picker.page())
  return list
}

/** Picks an option by its name in the list, as a person would. */
export async function pickOption(picker: Locator, name: string): Promise<void> {
  const list = await openList(picker)
  await list.getByRole('option', { name, exact: true }).click()
  await expect(list).toBeHidden()
}

/** The group labels the open list shows, in order. */
export const groupNames = async (list: Locator): Promise<string[]> =>
  (await list.locator('[data-slot=select-label]').allTextContents()).map((text) => text.trim())

/** Closes an open list without picking. */
export async function closeList(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(listOf(page)).toBeHidden()
}

/** Picks an option by touch, each option a full touch target. */
export async function tapOption(picker: Locator, name: string): Promise<void> {
  await picker.tap()
  const list = listOf(picker.page())
  const option = list.getByRole('option', { name, exact: true })
  await expect(option).toBeVisible()
  await expectTouchTarget(option, `${name} option`)
  await option.tap()
  await expect(list).toBeHidden()
}

/** Picks the option at a position in the list, for lists whose names the test does not know. */
export async function pickIndex(picker: Locator, index: number): Promise<void> {
  const list = await openList(picker)
  await list.getByRole('option').nth(index).click()
  await expect(list).toBeHidden()
}
