import type { Locator } from '@playwright/test'
import { expect } from './fixtures.js'

/** The affirmative is the filled button and the negative an outline one, in `place`. */
export async function expectAnswerStyles(place: Locator, allow: string, deny: string): Promise<void> {
  await expect(place.getByRole('button', { name: allow, exact: true })).toHaveAttribute('data-variant', 'default')
  await expect(place.getByRole('button', { name: deny, exact: true })).toHaveAttribute('data-variant', 'outline')
}
