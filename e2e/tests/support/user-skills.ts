import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { APIRequestContext } from '@playwright/test'
import { paths } from './env.js'
import { expect } from './fixtures.js'
import { commandNames, seedAgent } from './plugin-commands.js'

/**
 * An agent whose menu was listed fresh, then a new skill in the user's own folder. Returns the
 * agent's id, the skill's name and a way to remove the skill again.
 */
export async function agentThenNewUserSkill(
  request: APIRequestContext,
): Promise<{ taskId: string; skill: string; remove: () => void }> {
  const taskId = await seedAgent()
  await expect.poll(async () => commandNames(request, taskId), { timeout: 90_000 }).toContain('compact')
  const skill = `write-note-${randomUUID().slice(0, 6)}`
  expect(await commandNames(request, taskId)).not.toContain(skill)

  const folder = path.join(paths.claudeHome, 'skills', skill)
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(
    path.join(folder, 'SKILL.md'),
    `---\nname: ${skill}\ndescription: Writes a short note for the e2e run\n---\n\nWrite the note.\n`,
  )
  return {
    taskId,
    skill,
    remove: () => {
      fs.rmSync(folder, { recursive: true, force: true })
    },
  }
}
