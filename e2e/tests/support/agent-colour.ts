import type { Locator, Page } from '@playwright/test'
import { messageBox, seedCalmChat } from './calm-chat.js'
import { seedChangeRequest } from './change-requests.js'
import { openSeedDb } from './db.js'
import { unique } from './fixtures.js'

/** Preset agent colours: two to tell apart, and orange beside the attention colour. */
export const COLOURS = { teal: '#3baca6', pink: '#e05b9e', orange: '#e77f3e' } as const

/** Sets an agent's colour in the database the UI reads. */
export async function colourAgent(id: string, color: string | null): Promise<void> {
  const db = openSeedDb()
  await db.run('UPDATE task SET color = ? WHERE id = ?', color, id)
  await db.close()
}

/** A seeded Calm chat, with the user's prompt in it, in the colour given. */
export async function colouredChat(title: string, color: string | null): Promise<string> {
  const id = await seedCalmChat(unique(title))
  await colourAgent(id, color)
  return id
}

/** An agent in the colour given that waits on the user to answer a host request. */
export async function colouredAsker(color: string): Promise<string> {
  const { taskId } = await seedChangeRequest(
    { kind: 'allow_host', host: '*.colour.example.com', port: 443 },
    'Asks for access to *.colour.example.com:443',
  )
  await colourAgent(taskId, color)
  return taskId
}

/** A custom property as a computed colour, read inside the element so it sees what that inherits. */
export async function colourIn(locator: Locator, name: string): Promise<string> {
  return locator.evaluate((element, token) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${token})`
    element.append(probe)
    const colour = getComputedStyle(probe).color
    probe.remove()
    return colour
  }, name)
}

/** The open agent's colour variable as its view resolves it; empty where none is set. */
export async function agentVar(page: Page): Promise<string> {
  return messageBox(page).evaluate((element) => getComputedStyle(element).getPropertyValue('--agent').trim())
}

/** The rounded box inside the message box, which draws the focus ring. */
export const roundBox = (page: Page) => page.getByRole('main').getByTestId('message-box')

export const reply = (page: Page) => page.getByRole('combobox', { name: 'Reply' })

export const sendButton = (page: Page) => roundBox(page).getByRole('button', { name: 'Send', exact: true })
