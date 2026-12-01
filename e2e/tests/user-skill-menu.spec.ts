import { expect, test } from './support/fixtures.js'
import { agentThenNewUserSkill } from './support/user-skills.js'

test("a skill added to the user's folder joins a fresh menu when it opens again", async ({ page, request }) => {
  test.setTimeout(240_000)
  const { taskId, skill, remove } = await agentThenNewUserSkill(request)
  try {
    await page.goto(`/#agents/${taskId}`)
    await expect(page.getByText('Seeded prompt for the plugin agent.')).toBeVisible()
    await page.getByRole('combobox', { name: 'Reply' }).fill(`/${skill}`)
    const list = page.getByRole('listbox', { name: 'Command suggestions' })
    await expect(list.getByRole('option', { name: new RegExp(`/${skill}`) })).toBeVisible({ timeout: 90_000 })
  } finally {
    remove()
  }
})
