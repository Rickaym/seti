import { MCP_HOST_WARNING, type AuditPage, type Envelope, type McpSelectionEntry, type Task } from '@seti/shared'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'
import { addHostServer } from './support/host-mcp.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

const PROBE_TIMEOUT_MS = 60_000
const PROBING = /Starting Claude Code and waiting for MCP servers/

test('Host runs a stdio server of the user config on this machine once the user reads what it means', async ({
  page,
  request,
}) => {
  test.setTimeout(PROBE_TIMEOUT_MS * 3)
  const server = addHostServer()
  try {
    await request.post('/api/capabilities/refresh', { data: {}, timeout: PROBE_TIMEOUT_MS })
    await page.goto('/#settings/mcp')
    const main = page.getByRole('main')
    await expect(main.getByText(PROBING)).toBeHidden({ timeout: PROBE_TIMEOUT_MS })
    const host = main.getByRole('switch', { name: `${server.name} runs on the host` })
    await expect(host).not.toBeChecked()
    await host.click()
    const dialog = page.getByRole('dialog', { name: 'Run on the host' })
    await expect(dialog).toContainText(MCP_HOST_WARNING)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(host).not.toBeChecked()
    await host.click()
    await dialog.getByRole('button', { name: 'Run here' }).click()
    await expect(toasts(page).filter({ hasText: `${server.name} runs on the host` })).toBeVisible()
    await expect(host).toBeChecked()
    const selection = await apiData<McpSelectionEntry[]>(request, '/mcp/selection')
    expect(selection.find((entry) => entry.name === server.name)?.host).toBe('on')
    const audit = await apiData<AuditPage>(request, `/audit?kind=mcp.host_changed&q=${server.name}&limit=5`)
    expect(audit.events.map((event) => event.summary)).toContain(
      `Turned on Runs on the host for MCP server ${server.name}`,
    )
    await host.click()
    await expect(host).not.toBeChecked()
  } finally {
    await server.remove(request)
  }
})

test.describe('an agent using a server Seti runs on the host', () => {
  test.use({ serverEnv: FAKE_CLAUDE_ENV })

  test('waits for the user on each call, and the server gets exactly what the user allowed', async ({
    page,
    request,
  }) => {
    const server = addHostServer()
    try {
      expect((await request.put(`/api/mcp/host/${server.name}`, { data: { on: true } })).ok()).toBe(true)
      const response = await request.post('/api/tasks', {
        data: {
          title: unique('Host relay'),
          prompt: `Please call mcp ${server.name} echo {"text":"from the agent"}`,
          sandbox: true,
        },
      })
      expect(response.ok(), 'POST /api/tasks').toBe(true)
      const { id } = ((await response.json()) as Envelope<Task>).data
      await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).blocked).not.toBeNull()
      expect(server.calls()).toEqual([])

      await page.goto(`/#agents/${id}`)
      const card = page.getByRole('main').getByRole('region', { name: /^Permission request for / })
      await expect(card).toContainText(`${server.name}.echo`)
      const text = card.getByRole('group', { name: 'Call fields' }).getByRole('textbox', { name: 'text' })
      await expect(text).toHaveValue('from the agent')
      await text.fill('edited by you')
      await card.getByRole('button', { name: 'Allow', exact: true }).click()
      await expect(page.getByRole('main').getByText('echo: edited by you')).toBeVisible()
      expect(server.calls()).toEqual([{ text: 'edited by you' }])
      await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('idle')
    } finally {
      await server.remove(request)
    }
  })
})
