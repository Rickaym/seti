import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { APIRequestContext, Page } from '@playwright/test'
import { paths } from './env.js'
import { expect } from './fixtures.js'
import { commandNames, seedAgent } from './plugin-commands.js'

/** A skill in the user's own folder that no list holds yet; `add` writes it, `remove` deletes it. */
function newUserSkill() {
  const name = `write-note-${randomUUID().slice(0, 6)}`
  const folder = path.join(paths.claudeHome, 'skills', name)
  return {
    name,
    add: () => {
      fs.mkdirSync(folder, { recursive: true })
      fs.writeFileSync(
        path.join(folder, 'SKILL.md'),
        `---\nname: ${name}\ndescription: Writes a short note for the e2e run\n---\n\nWrite the note.\n`,
      )
    },
    remove: () => {
      fs.rmSync(folder, { recursive: true, force: true })
    },
  }
}

/**
 * Opens an agent's menu while its list is fresh and lacks a new skill, adds the skill to the
 * user's folder, then opens the menu again until the skill is listed.
 */
export async function userSkillJoinsOpenMenu(page: Page, request: APIRequestContext): Promise<void> {
  const taskId = await seedAgent()
  await expect.poll(async () => commandNames(request, taskId), { timeout: 90_000 }).toContain('compact')
  const skill = newUserSkill()
  try {
    await page.goto(`/#agents/${taskId}`)
    await expect(page.getByText('Seeded prompt for the plugin agent.')).toBeVisible()
    const reply = page.getByRole('combobox', { name: 'Reply' })
    const list = page.getByRole('listbox', { name: 'Command suggestions' })
    await reply.fill(`/${skill.name}`)
    await expect(list.getByText('No matching commands')).toBeVisible()

    skill.add()
    const option = list.getByRole('option', { name: new RegExp(`/${skill.name}`) })
    await expect(async () => {
      await reply.fill('')
      await reply.fill(`/${skill.name}`)
      await expect(option).toBeVisible({ timeout: 3000 })
    }).toPass({ timeout: 90_000 })
  } finally {
    skill.remove()
  }
}
