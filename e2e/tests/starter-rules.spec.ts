import { STARTER_WORDS, starterLeftWords } from '@seti/shared'
import { expect, test, toasts } from './support/fixtures.js'
import {
  chatServers,
  removeChatServers,
  rulesFor,
  STARTER_TIMEOUT_MS,
  starterLabel,
  starterSet,
} from './support/starter-rules.js'

test('a chat server gets a starter set in plain words, applied in one tap or declined', async ({ page, request }) => {
  test.setTimeout(STARTER_TIMEOUT_MS)
  const [taken, declined] = await chatServers(request, 2)
  if (taken === undefined || declined === undefined) {
    throw new Error('no servers')
  }
  try {
    await page.goto('/#settings/permissions')
    const set = starterSet(page, taken)
    await expect(set).toContainText(starterLabel(taken))
    await expect(set).toContainText(`${STARTER_WORDS.allow.title} 1`)
    await expect(set).toContainText(`${STARTER_WORDS.review.title} 1`)
    await expect(set).toContainText(`${STARTER_WORDS.ask.title} 1`)
    await expect(set).toContainText(STARTER_WORDS.review.does)
    await expect(set).toContainText('send_message')
    await expect(set).toContainText(starterLeftWords(1))
    expect(await rulesFor(request, taken)).toEqual([])

    await set.getByRole('button', { name: 'Apply' }).click()
    await expect(toasts(page).filter({ hasText: `Added the starter rules for ${starterLabel(taken)}` })).toBeVisible()
    await expect(set).toBeHidden()
    expect(await rulesFor(request, taken)).toEqual([
      `allow mcp__${taken.name}__list_chats`,
      `review mcp__${taken.name}__send_message`,
      `ask mcp__${taken.name}__delete_message`,
    ])
    await expect(page.getByRole('region', { name: 'Global rules' })).toContainText(`mcp__${taken.name}__send_message`)

    const other = starterSet(page, declined)
    await other.getByRole('button', { name: 'Decline' }).click()
    await expect(other).toBeHidden()
    expect(await rulesFor(request, declined)).toEqual([])
    await page.reload()
    await expect(page.getByRole('region', { name: 'Global rules' })).toBeVisible()
    await expect(starterSet(page, declined)).toBeHidden()
  } finally {
    await removeChatServers(request, [taken, declined])
  }
})

test('the rules list says what rules are for and how a command-line sender is marked', async ({ page }) => {
  await page.goto('/#settings/permissions')
  const hint = page.getByTestId('cli-sender-hint')
  await expect(hint).toContainText('Bash(chat-cli send:*)')
  await expect(hint).not.toHaveClass(/destructive|warning/)
})
