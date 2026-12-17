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
import { agentHeader } from './support/calm-header.js'
import { paths } from './support/env.js'
import { expect, test } from './support/fixtures.js'
import { runCommand } from './support/frame.js'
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

test('exports an agent from its More menu and loads the file back as a new agent with its chat', async ({
  page,
}, info) => {
  const session = seedMovedSession()
  seeded.push(session)
  const source = await importMoved(page.request, session)
  created.push(source.id)
  await page.goto(`/#agents/${source.id}`)
  await expect(page.getByRole('region', { name: 'Transcript' }).getByText(session.reply)).toBeVisible()

  await agentHeader(page).getByRole('button', { name: 'More actions' }).click()
  const exporting = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'Export to a file another Seti can load' }).click()
  const download = await exporting
  expect(download.suggestedFilename()).toBe(`${session.title.toLowerCase().replaceAll(' ', '-')}.seti-agent.gz`)
  const file = await savedFile(download, info.outputDir)

  await page.goto('/#agents')
  await runCommand(page, 'Import sessions')
  const dialog = page.getByRole('dialog', { name: 'Import sessions' })
  await expect(dialog.getByText('From file loads an agent exported from another Seti.')).toBeVisible()
  const choosing = page.waitForEvent('filechooser')
  await dialog.getByRole('button', { name: 'Load an agent file' }).click()
  await (await choosing).setFiles(file)
  await expect(dialog).toBeHidden()

  const loaded = await loadedAgent(page.request, source)
  created.push(loaded.id)
  await expect(page).toHaveURL(new RegExp(`#agents/${loaded.id}$`))
  expect(loaded).toMatchObject({ runtime: 'claude', status: 'idle', sandbox: true, source_session_id: null })
  expect(loaded.cwd).not.toBe(source.cwd)
  expect(loaded.session_id).not.toBe(source.session_id)
  const pane = page.getByRole('region', { name: 'Transcript' })
  await expect(pane.getByText(session.prompt)).toBeVisible()
  await expect(pane.getByText(session.reply)).toBeVisible()
  await expectAudited(page.request, source, loaded, session.prompt)
})

test('Export says it is preparing the file and cannot start twice until the file is ready', async ({ page }) => {
  const session = seedMovedSession()
  seeded.push(session)
  const source = await importMoved(page.request, session)
  created.push(source.id)
  const release = await holdExport(page)
  await page.goto(`/#agents/${source.id}`)
  await agentHeader(page).getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Export to a file another Seti can load' }).click()
  await expect(page.getByText('Preparing the file...')).toBeVisible()
  await expect(page.getByRole('menu')).toBeHidden()
  await agentHeader(page).getByRole('button', { name: 'More actions' }).click()
  await expect(page.getByRole('menuitem', { name: 'Export, preparing the file' })).toBeDisabled()
  await page.keyboard.press('Escape')
  const exporting = page.waitForEvent('download')
  release()
  await exporting
  await expect(page.getByText('Exported to a file')).toBeVisible()
})

test.describe('a file that is not an agent file', () => {
  test.use({ allowedHttpStatuses: [400], failureToasts: true })

  test('says why a file that is not an agent file cannot be loaded', async ({ page }, info) => {
    const file = path.join(info.outputDir, 'notes.seti-agent.gz')
    fs.mkdirSync(info.outputDir, { recursive: true })
    fs.writeFileSync(file, 'just some notes')
    await page.goto('/#agents')
    await runCommand(page, 'Import sessions')
    const dialog = page.getByRole('dialog', { name: 'Import sessions' })
    const choosing = page.waitForEvent('filechooser')
    await dialog.getByRole('button', { name: 'Load an agent file' }).click()
    await (await choosing).setFiles(file)
    await expect(page.getByText(/This is not a Seti agent file/)).toBeVisible()
    await expect(dialog).toBeVisible()
  })
})
