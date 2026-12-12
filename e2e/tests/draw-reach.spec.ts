import fs from 'node:fs'
import path from 'node:path'
import type { WorkspaceEntry } from '@seti/shared'
import {
  drawBoxAndText,
  drawing,
  drawingsIn,
  drawn,
  elementCount,
  EXCALIDRAW_UNLOAD,
  openFiles,
  seedDrawingAgent,
  withDrawMod,
} from './support/drawings.js'
import { apiData, expect, test } from './support/fixtures.js'
import { grid, toggleGrid } from './support/grid.js'
import { modToggle, setModEnabled } from './support/mods.js'
import { pickOption } from './support/select.js'
import { screenOf, terminalIn, typedInput, openTerminalAlone } from './support/terminal.js'
import { filesPanel, openViewerFile } from './support/viewer-files.js'

test.use({ allowedConsoleErrors: [EXCALIDRAW_UNLOAD] })

test('turning Draw on in Settings offers New drawing at once, which asks which agent there', async ({
  page,
  request,
}) => {
  const { id, dir } = await seedDrawingAgent()
  try {
    await page.goto('/#settings/mods')
    await modToggle(page, 'Draw').click()
    await expect(modToggle(page, 'Draw')).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Control+k')
    await page.keyboard.type('>New drawing')
    await page.getByRole('option', { name: /^New drawing/ }).click()
    const picker = page.getByRole('dialog', { name: 'New drawing' })
    await picker.getByRole('option', { name: new RegExp(path.basename(dir)) }).click()
    await expect(picker).toBeHidden()
    await expect(elementCount(page)).toHaveText('0 elements')
    expect(page.url()).toContain(`#agents/${id}`)
    expect(drawingsIn(dir).filter((name) => name.startsWith('drawing-'))).toHaveLength(1)
  } finally {
    await setModEnabled(request, 'draw', false)
  }
})

test("the mod's row and page offer New drawing with its keys, as the shortcut guide does", async ({
  page,
  request,
}) => {
  await seedDrawingAgent()
  await withDrawMod(request, async () => {
    await page.goto('/#settings/mods')
    const row = page.getByRole('main').getByRole('listitem', { name: 'Draw', exact: true })
    await expect(row.getByRole('button', { name: 'New drawing' })).toBeVisible()
    await page.keyboard.press('Control+/')
    const guide = page.getByRole('dialog', { name: /Shortcuts/ })
    const entry = guide.locator('dl > div').filter({ has: page.getByText('New drawing', { exact: true }) })
    await expect(entry.locator('kbd')).toHaveText(['Ctrl', 'Shift', 'D'])
    await page.keyboard.press('Escape')
    await page.goto('/#settings/mods/draw')
    await expect(page.getByRole('main').getByText('Ctrl+Shift+D', { exact: true })).toBeVisible()
    await page.getByRole('main').getByRole('button', { name: 'New drawing' }).click()
    const picker = page.getByRole('dialog', { name: 'New drawing' })
    await expect(picker.getByText("A drawing goes under docs/ in an agent's folder. Which agent?")).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(picker).toBeHidden()
  })
})

test("Ctrl+K and Ctrl+Shift+D reach Seti from the canvas, and the canvas's own link editor stays shut", async ({
  page,
  request,
}) => {
  const { id, dir } = await seedDrawingAgent()
  await withDrawMod(request, async () => {
    await page.goto(`/#agents/${id}`)
    await openFiles(page)
    await openViewerFile(page, 'arch.excalidraw')
    await expect(elementCount(page)).toHaveText('5 elements')
    await drawing(page).locator('.excalidraw').focus()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Control+k')
    await expect(page.getByRole('dialog', { name: 'Search Seti' })).toBeVisible()
    await expect(page.locator('.excalidraw-hyperlinkContainer')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await drawing(page).locator('.excalidraw').focus()
    await page.keyboard.press('Control+Shift+D')
    await expect.poll(() => drawingsIn(dir)).toHaveLength(2)
  })
})

test("Files' New file menu makes a drawing in the folder on show", async ({ page, request }) => {
  const { id, dir } = await seedDrawingAgent()
  await withDrawMod(request, async () => {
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

test('Ctrl+Shift+D makes a drawing with nothing focused, in the chat box and in a terminal', async ({
  page,
  request,
}) => {
  const { id, dir } = await seedDrawingAgent()
  await withDrawMod(request, async () => {
    await page.goto('/#settings')
    await expect(page.getByRole('main')).toBeVisible()
    const picker = page.getByRole('dialog', { name: 'New drawing' })
    // The chord binds once the mod's UI half has loaded, which a slow machine takes a while for.
    await expect(async () => {
      await page.keyboard.press('Control+Shift+D')
      await expect(picker).toBeVisible({ timeout: 1000 })
    }).toPass()
    await page.keyboard.press('Escape')

    await page.goto(`/#agents/${id}`)
    const reply = page.getByRole('combobox', { name: 'Reply' })
    await reply.fill('draft')
    await page.keyboard.press('Control+Shift+D')
    await expect.poll(() => drawingsIn(dir)).toHaveLength(2)
    await expect(reply).toHaveValue('draft')

    const created = await request.post('/api/tasks', { data: { title: 'Shell', prompt: 'hi', sandbox: false } })
    expect(created.ok()).toBe(true)
    const shell = ((await created.json()) as { data: { id: string } }).data.id
    await page.goto(`/#agents/${shell}`)
    const sent = typedInput(page)
    await openTerminalAlone(page)
    const scope = terminalIn(page)
    await expect(screenOf(scope)).toContainText('$ ')
    await scope.locator('.xterm-helper-textarea').focus()
    await page.keyboard.press('Control+Shift+D')
    await expect(picker).toBeVisible()
    expect(sent, 'the shell never got the chord').toEqual([])
  })
})

test('in the grid, New drawing is listed with an agent in the address and without one', async ({ page, request }) => {
  const { id, dir } = await seedDrawingAgent()
  const [main] = await apiData<WorkspaceEntry[]>(request, '/workspaces')
  const layoutPath = `/api/mods/grid/layouts/${main?.id ?? ''}`
  const layout = { panels: [{ i: 'p1', agent: id, x: 0, y: 0, w: 12, h: 24 }], locked: false }
  expect((await request.put(layoutPath, { data: { layout } })).ok()).toBe(true)
  try {
    await withDrawMod(request, async () => {
      await page.goto('/#agents')
      await toggleGrid(page)
      await expect(grid(page)).toHaveCount(1)
      await page.keyboard.press('Control+k')
      await page.keyboard.type('>New drawing')
      await page.getByRole('option', { name: /^New drawing/ }).click()
      const picker = page.getByRole('dialog', { name: 'New drawing' })
      await expect(picker.getByRole('option', { name: new RegExp(path.basename(dir)) })).toBeVisible()
      await page.keyboard.press('Escape')

      await page.goto(`/#agents/${id}`)
      await expect(grid(page)).toHaveCount(1)
      await page.keyboard.press('Control+k')
      await page.keyboard.type('>New drawing')
      await page.getByRole('option', { name: /^New drawing/ }).click()
      await expect.poll(() => drawingsIn(dir)).toHaveLength(2)
    })
  } finally {
    await request.put(layoutPath, { data: { layout: { panels: [], locked: false } } })
  }
})
