import fs from 'node:fs'
import path from 'node:path'
import { CODE_FILES, seedCodeAgent } from './support/code-files.js'
import { holdEditorChunk, typeAsEditorMounts } from './support/editor-swap.js'
import { expect, test } from './support/fixtures.js'
import { filesPanel, openViewerFile } from './support/viewer-files.js'

test('on a phone, keys typed as the code editor loads land in order at the caret', async ({ page }) => {
  const { id, dir } = await seedCodeAgent()
  const release = await holdEditorChunk(page)
  await page.goto(`/#agents/${id}`)
  await page.getByRole('main').getByRole('button', { name: 'More actions' }).tap()
  await page.getByRole('dialog', { name: 'Agent actions' }).getByRole('button', { name: 'Files' }).tap()
  const panel = filesPanel(page)
  await openViewerFile(page, 'app.ts')

  await panel.getByRole('button', { name: 'Edit', exact: true }).tap()
  await expect(panel.getByRole('textbox', { name: 'Edit docs/app.ts' })).toBeFocused()
  await page.keyboard.press('ControlOrMeta+End')
  await typeAsEditorMounts(page, '/')
  release()
  await expect(panel.locator('.cm-content')).toContainText('/')
  await page.keyboard.type('/ phone\n')
  await expect(panel.locator('.cm-line')).toHaveCount(5)
  await page.keyboard.type('X')
  await expect(panel.locator('.cm-line').last()).toHaveText('X')

  await panel.getByRole('button', { name: 'Save' }).tap()
  await expect
    .poll(() => fs.readFileSync(path.join(dir, 'docs', 'app.ts'), 'utf8'))
    .toBe(`${CODE_FILES['app.ts']}// phone\nX`)
})
