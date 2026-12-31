import type { Page } from '@playwright/test'
import { CODEX_MODELS, modelLabel, type StartAgentInput } from '@seti/shared'
import { codexOff, codexReady, codexStandIn, PINNED_CODEX } from './support/codex.js'
import { expect, test } from './support/fixtures.js'
import { closeList, groupNames, openList, pickOption } from './support/select.js'

test.use({ allowedHttpStatuses: [409], failureToasts: true })

const CODEX_HINT = 'Codex is sandboxed. Rules decide which calls run.'

/** The runtime groups the model list shows, read with the list open and closed again after. */
async function groupsOf(page: Page) {
  const groups = await groupNames(await openList(page.getByRole('main').getByRole('combobox', { name: 'Model' })))
  await closeList(page)
  return groups
}

/** Holds the start request and answers it with a refusal, so no agent or Codex session starts. */
async function catchStart(page: Page): Promise<() => StartAgentInput | null> {
  let sent: StartAgentInput | null = null
  await page.route('**/api/tasks/start', async (route) => {
    sent = route.request().postDataJSON() as StartAgentInput
    await route.fulfill({ status: 409, json: { error: 'Held by the test' } })
  })
  return () => sent
}

/** Opens the start page afresh, so it reads where the runtimes stand now. */
const startPage = async (page: Page) => {
  await page.goto('/#agents/new')
  await page.reload()
  const main = page.getByRole('main')
  await expect(main.getByLabel('Message')).toBeVisible()
  return main
}

test('the start page lists Codex models only while Codex is ready with a key', async ({ page, request }) => {
  await codexOff(request)
  try {
    let main = await startPage(page)
    await expect(main.getByRole('combobox', { name: 'Model' })).toHaveText('Default model')
    expect(await groupsOf(page), 'Codex is off').toEqual(['Claude Code'])
    await expect(main.getByText(CODEX_HINT)).toHaveCount(0)

    await request.put('/api/runtimes/codex', { data: { enabled: true, program: codexStandIn(PINNED_CODEX) } })
    main = await startPage(page)
    await expect(main.getByRole('combobox', { name: 'Model' })).toHaveText('Default model')
    expect(await groupsOf(page), 'no key in the default credential').toEqual(['Claude Code'])

    await codexReady(request)
    main = await startPage(page)
    const model = main.getByRole('combobox', { name: 'Model' })
    await expect(model).toHaveText('Default model')
    expect(await groupsOf(page)).toEqual(['Claude Code', 'Codex'])
    const list = await openList(model)
    await expect(list.getByRole('group', { name: 'Claude Code' }).getByRole('option').first()).toHaveText(
      'Default model',
    )
    await expect(list.getByRole('group', { name: 'Codex' }).getByRole('option')).toHaveText(
      CODEX_MODELS.map((id) => modelLabel(id)),
    )
    await closeList(page)
    await expect(main.getByRole('combobox', { name: 'Effort' })).toHaveCount(0)
  } finally {
    await codexOff(request)
  }
})

test('picking a Codex model hides the sandbox toggle and starts the agent on Codex', async ({ page, request }) => {
  await codexReady(request)
  try {
    const main = await startPage(page)
    const model = main.getByRole('combobox', { name: 'Model' })
    const sandbox = main.getByRole('button', { name: 'Sandbox', exact: true })
    await expect(sandbox).toBeVisible()
    await pickOption(model, 'GPT-5.5')
    await expect(sandbox).toHaveCount(0)
    await expect(main.getByText(CODEX_HINT)).toBeVisible()
    const effort = main.getByRole('combobox', { name: 'Effort' })
    await expect((await openList(effort)).getByRole('option')).toHaveText([
      'Default',
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ])
    await closeList(page)
    await pickOption(effort, 'high')
    await expect(effort).toHaveText('high')

    const sent = await catchStart(page)
    await main.getByLabel('Message').fill('Run the tests')
    await main.getByRole('button', { name: 'Start agent' }).click()
    await expect.poll(sent).toMatchObject({ runtime: 'codex', model: 'gpt-5.5', effort: 'high' })
    expect(sent()?.sandbox).toBeUndefined()

    await pickOption(model, 'Default model')
    await expect(sandbox).toBeVisible()
    await expect(effort).toHaveCount(0)
    await expect(main.getByText(CODEX_HINT)).toHaveCount(0)

    await request.put('/api/runtimes/codex', { data: { evaluator_decides: false } })
    await startPage(page)
    await pickOption(model, 'GPT-5.5')
    await expect(main.getByText('Codex: sandboxed; asks before each call.')).toBeVisible()
  } finally {
    await codexOff(request)
  }
})

test('the untouched selector starts on Claude Code with the same body as before', async ({ page, request }) => {
  await codexReady(request)
  try {
    const main = await startPage(page)
    await expect(main.getByRole('combobox', { name: 'Model' })).toHaveText('Default model')
    const sent = await catchStart(page)
    await main.getByLabel('Message').fill('Tidy the README')
    await main.getByRole('button', { name: 'Start agent' }).click()
    await expect.poll(sent).toMatchObject({ prompt: 'Tidy the README' })
    expect(Object.keys(sent() ?? {}).filter((key) => ['runtime', 'model', 'effort', 'sandbox'].includes(key))).toEqual(
      [],
    )
  } finally {
    await codexOff(request)
  }
})
