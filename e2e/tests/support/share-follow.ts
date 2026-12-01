import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from './fixtures.js'
import { notice } from './request-notices.js'
import { seedShareAgent } from './shares.js'

/** A token-shaped string the secret scan flags; it unlocks nothing. */
export const FAKE_TOKEN = `ghp_${'f0llowT0ken'.repeat(4)}`

/** The change a follow test makes after the link exists, and how long the follower may take. */
export const CHANGE_MS = 30_000

/** An agent whose docs folder holds a status note the tests edit after sharing it. */
export async function seedFollowAgent() {
  const agent = await seedShareAgent()
  fs.writeFileSync(path.join(agent.dir, 'docs', 'status.md'), '# Status\n\nAll systems normal.\n')
  return agent
}

/** Writes the status note as the agent would. */
export function editStatus(dir: string, body: string): void {
  fs.writeFileSync(path.join(dir, 'docs', 'status.md'), `# Status\n\n${body}\n`)
}

/** Reloads the link until it shows the text, as a visitor who opens it again would. */
export async function expectLinkShows(viewer: Page, url: string, text: string): Promise<void> {
  await expect
    .poll(
      async () => {
        await viewer.goto(url)
        return (await viewer.locator('body').innerText()).includes(text)
      },
      { timeout: CHANGE_MS },
    )
    .toBe(true)
}

/** The notification of a held change of the agent's shared file. */
export const heldNotice = (page: Page, agent: string) => notice(page, 'Share held', agent)
