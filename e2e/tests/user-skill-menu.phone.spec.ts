import { test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { userSkillJoinsOpenMenu } from './support/user-skills.js'

test("a skill added to the user's folder joins a fresh menu on the phone", async ({ page, request }) => {
  test.setTimeout(240_000)
  await userSkillJoinsOpenMenu(page, request)
  await expectFitsPhone(page, 'the command menu with a new skill')
})
