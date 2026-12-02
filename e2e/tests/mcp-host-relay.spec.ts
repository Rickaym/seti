import type { Envelope, Task } from '@seti/shared'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { addHostServer } from './support/host-mcp.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test("an agent's call of a host server waits for the user, and the server gets what the user allowed", async ({
  page,
  request,
}) => {
  const server = addHostServer()
  try {
    await expect
      .poll(async () => {
        server.ensure()
        return (await request.put(`/api/mcp/host/${server.name}`, { data: { on: true } })).ok()
      })
      .toBe(true)
    server.ensure()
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
    await expect(card).toContainText('Echo in E2e-host')
    await card.getByRole('button', { name: 'Edit', exact: true }).click()
    const text = card.getByRole('group', { name: 'Call fields' }).getByRole('textbox', { name: 'text' })
    await expect(text).toHaveValue('from the agent')
    await text.fill('edited by you')
    await card.getByRole('button', { name: 'Allow', exact: true }).click()
    await expect.poll(() => server.calls()).toEqual([{ text: 'edited by you' }])
    await expect(page.getByRole('main').getByText(/^echo: edited by you/)).toBeAttached()
    await expect(page.getByRole('main').getByText(/The user edited this call in Seti/)).toBeAttached()
    await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('idle')
  } finally {
    await server.remove(request)
  }
})
