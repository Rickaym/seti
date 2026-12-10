import { startRootedAgent } from './support/agent-root.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { tapOption } from './support/select.js'
import { filesPanel } from './support/viewer-files.js'

test("on a phone a new agent's Files shows Folder and Files, each a root a finger can pick", async ({
  page,
  request,
}) => {
  const task = await startRootedAgent(request)
  await page.goto(`/#agents/${task.id}`)
  await page.getByRole('main').getByRole('button', { name: 'More actions' }).tap()
  await page.getByRole('dialog', { name: 'Agent actions' }).getByRole('button', { name: 'Files' }).tap()
  const panel = filesPanel(page)
  const files = panel.getByRole('list', { name: 'Files' })
  const select = panel.getByRole('combobox', { name: 'Root' })
  await tapOption(select, 'Folder')
  await expect(files.getByRole('button', { name: /^plan\.md/ })).toBeVisible()
  await expectFitsPhone(page, "the files sheet at a new agent's working folder")

  await tapOption(select, 'Files')
  await expect(files.getByRole('button', { name: /^report\.md/ })).toBeVisible()
  await tapOption(select, 'Folder')
  await expect(files.getByRole('button', { name: /^plan\.md/ })).toBeVisible()
  await page.goto('/#agents')
  expect((await request.delete(`/api/tasks/${task.id}`)).ok()).toBe(true)
})
