import { dreamNow, dreamRow, dreams, dreamt, idleAgent, lastMemoryActor, openDreams } from './support/dreams.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectSwitchTarget, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('on a phone the agent settings start no dream, and the log undoes a dream by touch', async ({ page, request }) => {
  const id = await idleAgent(request)
  await dreamNow(request)
  await dreamt(request, id)
  await page.goto(`/#agents/${id}`)
  await page.getByRole('main').getByRole('button', { name: 'Agent settings' }).tap()
  await page.getByRole('tab', { name: 'Session' }).tap()
  const nightly = dreams(page).getByRole('switch', { name: 'Nightly' })
  await nightly.scrollIntoViewIfNeeded()
  await expectSwitchTarget(nightly)
  await expect(page.getByRole('button', { name: /Dream now|Dreaming|Last dream/ })).toHaveCount(0)

  await openDreams(page)
  const undo = (await dreamRow(page, request, id)).getByRole('button', { name: 'Undo MEMORY.md' })
  await undo.scrollIntoViewIfNeeded()
  await expectTouchTarget(undo)
  await expectFitsPhone(page, 'the dream log with an Undo')
  await undo.tap()
  await expect.poll(async () => lastMemoryActor(request, id)).toBe('user')
})
