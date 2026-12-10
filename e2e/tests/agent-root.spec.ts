import fs from 'node:fs'
import path from 'node:path'
import { startRootedAgent } from './support/agent-root.js'
import { expect, test } from './support/fixtures.js'
import { closeList, openList, pickOption } from './support/select.js'
import { filesPanel } from './support/viewer-files.js'

test("a new agent works in its root's working folder, and Files shows Folder and Files", async ({ page, request }) => {
  const task = await startRootedAgent(request)
  expect(path.basename(task.root)).toBe(task.id)
  expect(task.cwd).toBe(path.join(task.root, 'rw', 'work'))
  expect(fs.statSync(task.root).mode & 0o777).toBe(0o700)

  await page.goto(`/#agents/${task.id}`)
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const panel = filesPanel(page)
  const files = panel.getByRole('list', { name: 'Files' })
  const select = panel.getByRole('combobox', { name: 'Root' })
  const list = await openList(select)
  await expect(list.getByRole('option', { name: 'Folder', exact: true })).toBeVisible()
  await expect(list.getByRole('option', { name: 'Files', exact: true })).toBeVisible()
  for (const gone of ['Workspace', 'Sandbox home', 'Sandbox /tmp']) {
    await expect(list.getByRole('option', { name: gone, exact: true })).toHaveCount(0)
  }
  await closeList(page)

  await pickOption(select, 'Folder')
  await expect(files.getByRole('button', { name: /^plan\.md/ })).toBeVisible()
  await pickOption(select, 'Files')
  await expect(files.getByRole('button', { name: /^report\.md/ })).toBeVisible()
  await expect(files.getByRole('button', { name: /^plan\.md/ })).toHaveCount(0)
  await page.goto('/#agents')
  expect((await request.delete(`/api/tasks/${task.id}`)).ok()).toBe(true)
  await expect.poll(() => fs.existsSync(task.root)).toBe(false)
})
