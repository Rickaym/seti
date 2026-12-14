import fs from 'node:fs'
import path from 'node:path'
import { CODE_FILES, seedCodeAgent } from './support/code-files.js'
import { holdEditorChunk, typeAsEditorMounts } from './support/editor-swap.js'
import { expect, test } from './support/fixtures.js'
import { filesPanel, openViewerFile } from './support/viewer-files.js'

test('keys typed as the code editor loads land in order at the caret', async ({ page }) => {
  const { id, dir } = await seedCodeAgent()
  const release = await holdEditorChunk(page)
  await page.goto(`/#agents/${id}`)
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const panel = filesPanel(page)
  await openViewerFile(page, 'app.ts')
  const header = panel.getByTestId('viewer-header')

  await header.getByRole('button', { name: 'Edit', exact: true }).click()
  const field = panel.getByRole('textbox', { name: 'Edit docs/app.ts' })
  await expect(field).toBeFocused()
  await page.keyboard.press('ControlOrMeta+End')
  await typeAsEditorMounts(page, '/')
  release()
  await expect(panel.locator('.cm-content')).toContainText('/')
  await page.keyboard.type('/ saved\nX')
  await expect(panel.locator('.cm-line').last()).toHaveText('X')

  await header.getByRole('button', { name: 'Save' }).click()
  await expect
    .poll(() => fs.readFileSync(path.join(dir, 'docs', 'app.ts'), 'utf8'))
    .toBe(`${CODE_FILES['app.ts']}// saved\nX`)
})
