import { noProvenModel, type Task } from '@seti/shared'
import { openAgentSettings } from './support/agent-settings.js'
import { codexOff, codexReady } from './support/codex.js'
import { SESSION_PROMPT } from './support/fake-claude.js'
import { apiData, expect, test } from './support/fixtures.js'
import { SOME_PROVEN_ENV, seedUnofferedAgent, UNOFFERED } from './support/proven-models.js'
import { transcript } from './support/restart.js'
import { closeList, openList } from './support/select.js'

test.use({ serverEnv: SOME_PROVEN_ENV, allowedHttpStatuses: [400] })

test('the start box lists only the models that passed the checks, and the API refuses the rest', async ({
  page,
  request,
}) => {
  await codexReady(request)
  try {
    await page.goto('/#agents/new')
    const model = page.getByRole('main').getByRole('combobox', { name: 'Model' })
    const list = await openList(model)
    await expect(list.locator('[data-slot=select-label]')).toHaveText(['Claude Code', 'Codex'])
    await expect(list.getByRole('group', { name: 'Claude Code' }).getByRole('option')).toHaveText([
      'Default model',
      'Opus',
      'Haiku',
    ])
    await expect(list.getByRole('group', { name: 'Codex' }).getByRole('option')).toHaveText(['gpt-5.5'])
    await closeList(page)
    await expect(page.getByRole('main')).not.toContainText('unproven')

    const refused = await request.post('/api/tasks', { data: { title: 'Unproven', prompt: 'hi', model: 'gpt-6-luna' } })
    expect(refused.status()).toBe(400)
    expect(await refused.text()).toContain("gpt-6-luna has not passed Seti's checks, so no new agent starts on it.")
  } finally {
    await codexOff(request)
  }
})

test('a runtime with no proven model says why in Settings and cannot start an agent', async ({ page, request }) => {
  await page.goto('/#settings/runtimes')
  const gemini = page.getByRole('main').getByRole('region', { name: 'Gemini' })
  await expect(gemini.getByTestId('no-proven-model')).toHaveText(
    'No Gemini model is offered yet: asking you a question is the one check that fails, on every model.',
  )
  await expect(gemini.getByTestId('proof-gemini-4-carbon')).toContainText('1 failed')
  await expect(gemini.getByTestId('proof-gemini-4-carbon')).toContainText('Failed: Question')
  const codex = page.getByRole('main').getByRole('region', { name: 'Codex' })
  await expect(codex.getByTestId('no-proven-model')).toHaveCount(0)
  await expect(codex.getByTestId('proof-gpt-5.5')).toContainText('Offered')
  await codex.getByTestId('proof-gpt-6-luna').getByText('Not run').hover()
  await expect(page.getByRole('tooltip')).toContainText('Not offered until it passes every Seti check')

  const refused = await request.post('/api/tasks', { data: { title: 'Gemini', prompt: 'hi', runtime: 'gemini' } })
  expect(refused.status()).toBe(400)
  expect(await refused.text()).toContain(noProvenModel('gemini'))
})

test('an agent on a model no longer offered keeps running and says the model is not offered', async ({
  page,
  request,
}) => {
  const id = await seedUnofferedAgent('Older model')
  await page.goto(`/#agents/${id}`)
  const reply = page.getByRole('main').getByRole('combobox', { name: 'Reply' })
  await reply.fill(`Please, ${SESSION_PROMPT}?`)
  await reply.press('Enter')
  await expect(transcript(page)).toContainText('resumed none')
  expect((await apiData<Task>(request, `/tasks/${id}`)).requested_model).toBe(UNOFFERED)

  const session = await openAgentSettings(page, 'Session')
  await expect(session.getByTestId('task-model')).toHaveText(UNOFFERED)
  await expect(session.getByTestId('unoffered-model')).toHaveText('Not offered for new agents')
  await page.keyboard.press('Escape')
  expect((await request.delete(`/api/tasks/${id}`)).ok()).toBe(true)
})
