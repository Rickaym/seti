import { SAID_CALLS } from './support/fake-steps.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { clipped, expectOpened, expectRows, playSaid } from './support/working-line.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('on a phone the working line says what a command is for, and a long sentence clips to one line', async ({
  page,
  request,
}) => {
  const group = await playSaid(page, request)
  await expect(group.getByTestId('tool-group-last')).toHaveText(SAID_CALLS.at(-1)?.description ?? '')
  expect(await clipped(group.getByTestId('tool-group-last')), 'the live line clips a long sentence').toBe(true)
  await expectFitsPhone(page, 'the working line')

  await group.getByRole('button', { name: /Ran 4 commands/ }).tap()
  await expectRows(group)
  const long = group.locator('details').last()
  const sentence = long.getByTestId('tool-sentence')
  const lineHeight = (await group.getByTestId('tool-sentence').first().boundingBox())?.height ?? 0
  expect(await clipped(sentence), 'a closed row clips a long sentence').toBe(true)
  expect((await sentence.boundingBox())?.height ?? 0).toBeLessThanOrEqual(lineHeight + 1)

  await long.locator('summary').tap()
  const call = SAID_CALLS.at(-1)
  if (call !== undefined) {
    await expectOpened(long, call)
  }
  expect(await clipped(sentence), 'an opened row shows its whole sentence').toBe(false)
  await expectFitsPhone(page, 'an opened row with its command')
})
