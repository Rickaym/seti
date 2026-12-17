import fs from 'node:fs'
import path from 'node:path'
import {
  expectAudited,
  holdExport,
  importMoved,
  loadedAgent,
  savedFile,
  seedMovedSession,
  type MovedSession,
} from './support/agent-file.js'
import { paths } from './support/env.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { projectDir } from './support/sessions.js'

const created: string[] = []
const seeded: MovedSession[] = []

test.afterAll(async ({ request }) => {
  for (const id of created) {
    await request.delete(`/api/tasks/${id}`)
  }
  for (const session of seeded) {
    fs.rmSync(path.join(projectDir(paths.checkout), `${session.id}.jsonl`), { force: true })
  }
})

test('on a phone an agent exports from its actions sheet and loads back from Import', async ({ page }, info) => {
  const session = seedMovedSession()
  seeded.push(session)
  const source = await importMoved(page.request, session)
  created.push(source.id)
  await page.goto(`/#agents/${source.id}`)
  await expect(page.getByRole('region', { name: 'Transcript' }).getByText(session.reply)).toBeVisible()

  await page.getByRole('main').getByRole('button', { name: 'More actions' }).tap()
  const sheet = page.getByRole('dialog', { name: 'Agent actions' })
  const exportRow = sheet.getByRole('button', { name: 'Export to a file another Seti can load' })
  await expectTouchTarget(exportRow, 'Export')
  const exporting = page.waitForEvent('download')
  await exportRow.tap()
  const file = await savedFile(await exporting, info.outputDir)

  await page.goto('/#agents')
  const header = page
    .locator('[data-slot="page-bar"]')
    .filter({ has: page.getByRole('heading', { name: 'Agents', level: 1 }) })
  await header.getByRole('button', { name: 'More list actions' }).tap()
  await page.getByRole('menuitem', { name: 'Import sessions' }).tap()
  const dialog = page.getByRole('dialog', { name: 'Import sessions' })
  const fromFile = dialog.getByRole('button', { name: 'Load an agent file' })
  await expectTouchTarget(fromFile, 'From file')
  await expectFitsPhone(page, 'the import dialog with From file')
  const choosing = page.waitForEvent('filechooser')
  await fromFile.tap()
  await (await choosing).setFiles(file)
  await expect(dialog).toBeHidden()

  const loaded = await loadedAgent(page.request, source)
  created.push(loaded.id)
  const pane = page.getByRole('region', { name: 'Transcript' })
  await expect(pane.getByText(session.prompt)).toBeVisible()
  await expect(pane.getByText(session.reply)).toBeVisible()
  await expectAudited(page.request, source, loaded, session.prompt)
})

test('on a phone Export says it is preparing and stays off until the file is ready', async ({ page }) => {
  const session = seedMovedSession()
  seeded.push(session)
  const source = await importMoved(page.request, session)
  created.push(source.id)
  const release = await holdExport(page)
  await page.goto(`/#agents/${source.id}`)
  const more = page.getByRole('main').getByRole('button', { name: 'More actions' })
  await more.tap()
  await page
    .getByRole('dialog', { name: 'Agent actions' })
    .getByRole('button', { name: 'Export to a file another Seti can load' })
    .tap()
  await expect(page.getByText('Preparing the file...')).toBeVisible()
  await more.tap()
  const sheet = page.getByRole('dialog', { name: 'Agent actions' })
  await expect(sheet.getByRole('button', { name: 'Export, preparing the file' })).toBeDisabled()
  await page.keyboard.press('Escape')
  const exporting = page.waitForEvent('download')
  release()
  await exporting
  await expect(page.getByText('Exported to a file')).toBeVisible()
})
