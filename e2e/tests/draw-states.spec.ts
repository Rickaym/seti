import fs from 'node:fs'
import path from 'node:path'
import type { WorkspaceEntry } from '@seti/shared'
import {
  drawBoxAndText,
  drawReady,
  drawing,
  drawingsSurface,
  drawn,
  elementCount,
  EXCALIDRAW_UNLOAD,
  openFiles,
  ownDrawings,
  seedDrawingAgent,
  withOwnDrawings,
} from './support/drawings.js'
import { apiData, expect, test } from './support/fixtures.js'
import { grid } from './support/grid.js'
import { modToggle } from './support/mods.js'
import { pickOption } from './support/select.js'
import { screenOf, terminalButton, terminalIn, typedInput } from './support/terminal.js'
import { filesPanel } from './support/viewer-files.js'

test.use({ allowedConsoleErrors: [EXCALIDRAW_UNLOAD] })

test('turning Draw on offers New drawing at once, on its row and page too, with the shortcut shown', async ({
  page,
  request,
}) => {
  await withOwnDrawings(request, async () => {
    await request.patch('/api/mods/draw', { data: { enabled: false } })
    await page.goto('/#settings/mods')
    await modToggle(page, 'Draw').click()
    await expect(modToggle(page, 'Draw')).toHaveAttribute('aria-pressed', 'true')
    const row = page.getByRole('main').getByRole('listitem', { name: 'Draw', exact: true })
    await row.getByRole('button', { name: 'New drawing' }).click()
    await expect(elementCount(page)).toHaveText('0 elements')
    await drawingsSurface(page).getByRole('button', { name: 'Close drawings' }).click()

    await page.keyboard.press('Control+/')
    const guide = page.getByRole('dialog', { name: /Shortcuts/ })
    await expect(guide.getByText('Ctrl+Shift+D')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.goto('/#settings/mods/draw')
    await expect(page.getByRole('main').getByText('Ctrl+Shift+D', { exact: true })).toBeVisible()
    await page.getByRole('main').getByRole('button', { name: 'New drawing' }).click()
    await expect(drawingsSurface(page)).toBeVisible()
    expect(await ownDrawings.list(request)).toHaveLength(2)
  })
})

test('in the grid, Ctrl+Shift+D opens my drawings over it, and New drawing needs no agent', async ({
  page,
  request,
}) => {
  const { id } = await seedDrawingAgent()
  const [main] = await apiData<WorkspaceEntry[]>(request, '/workspaces')
  const layoutPath = `/api/mods/grid/layouts/${main?.id ?? ''}`
  const layout = { panels: [{ i: 'p1', agent: id, x: 0, y: 0, w: 12, h: 24 }], locked: false }
  expect((await request.put(layoutPath, { data: { layout } })).ok()).toBe(true)
  try {
    await withOwnDrawings(request, async () => {
      await page.goto('/#agents')
      await page.getByRole('button', { name: 'Grid', exact: true }).click()
      await expect(grid(page)).toHaveCount(1)
      await drawReady(page)
      await page.keyboard.press('Control+Shift+D')
      await drawingsSurface(page).getByRole('button', { name: 'New drawing' }).click()
      await expect(elementCount(page)).toHaveText('0 elements')
      await expect(grid(page)).toHaveCount(1)
    })
  } finally {
    await request.put(layoutPath, { data: { layout: { panels: [], locked: false } } })
  }
})

test('Ctrl+K and Ctrl+Shift+D reach Seti from the canvas, the chat box and a terminal', async ({ page, request }) => {
  const { id } = await seedDrawingAgent()
  await withOwnDrawings(request, async () => {
    await ownDrawings.create(request, 'Flow')
    await page.goto(`/#agents/${id}`)
    const reply = page.getByRole('combobox', { name: 'Reply' })
    await reply.fill('draft')
    await drawReady(page)
    await page.keyboard.press('Control+Shift+D')
    await expect(drawingsSurface(page)).toBeVisible()
    await expect(reply).toHaveValue('draft')
    await drawingsSurface(page).getByRole('button', { name: 'Open Flow' }).click()
    await drawing(page).locator('.excalidraw').focus()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Control+k')
    await expect(page.getByRole('dialog', { name: 'Search Seti' })).toBeVisible()
    await expect(page.locator('.excalidraw-hyperlinkContainer')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await drawing(page).locator('.excalidraw').focus()
    await drawReady(page)
    await page.keyboard.press('Control+Shift+D')
    await expect(drawingsSurface(page)).toHaveCount(0)

    const created = await request.post('/api/tasks', { data: { title: 'Shell', prompt: 'hi', sandbox: false } })
    const shell = ((await created.json()) as { data: { id: string } }).data.id
    await page.goto(`/#agents/${shell}`)
    const sent = typedInput(page)
    await terminalButton(page).click()
    const scope = terminalIn(page)
    await expect(screenOf(scope)).toContainText('$ ')
    await scope.locator('.xterm-helper-textarea').focus()
    await drawReady(page)
    await page.keyboard.press('Control+Shift+D')
    await expect(drawingsSurface(page)).toBeVisible()
    expect(sent, 'the shell never got the chord').toEqual([])
  })
})

test("Files' New file menu makes an .excalidraw file in the folder on show", async ({ page, request }) => {
  const { id, dir } = await seedDrawingAgent()
  await withOwnDrawings(request, async () => {
    await page.goto(`/#agents/${id}`)
    const panel = await openFiles(page)
    await pickOption(panel.getByRole('combobox', { name: 'Root' }), path.basename(dir))
    await panel.getByRole('button', { name: 'New file' }).click()
    await page.getByRole('menuitem', { name: 'New drawing' }).click()
    await panel.getByRole('textbox', { name: 'New file name' }).fill('flow')
    await panel.getByRole('button', { name: 'Create' }).click()
    await expect(filesPanel(page).getByRole('region', { name: 'File flow.excalidraw' })).toBeVisible()
    await drawBoxAndText(page, 'Flow')
    const flow = path.join(dir, 'flow.excalidraw')
    await expect.poll(() => (fs.existsSync(flow) ? drawn(flow).texts : [])).toEqual(['Flow'])
  })
})
