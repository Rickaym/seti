import { test } from './support/fixtures.js'
import { userSkillJoinsOpenMenu } from './support/user-skills.js'

test("a skill added to the user's folder joins a fresh menu when it opens again", async ({ page, request }) => {
  test.setTimeout(240_000)
  await userSkillJoinsOpenMenu(page, request)
})
