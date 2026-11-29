import type { Envelope, Task } from '@seti/shared'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { addHostServer } from './support/host-mcp.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test("a phone answers an agent's call of a host server, which runs only once allowed", async ({ page, request }) => {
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
      data: { title: unique('Host relay'), prompt: `Please call mcp ${server.name} echo {"text":"hi"}`, sandbox: true },
    })
    expect(response.ok(), 'POST /api/tasks').toBe(true)
    const { id } = ((await response.json()) as Envelope<Task>).data
    await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).blocked).not.toBeNull()

    await page.goto(`/#agents/${id}`)
    const card = page.getByRole('main').getByRole('region', { name: /^Permission request for / })
    await expect(card).toContainText(`${server.name} echo`)
    const allow = card.getByRole('button', { name: 'Allow', exact: true })
    await expectTouchTarget(allow)
    await expectFitsPhone(page, 'host server request')
    expect(server.calls()).toEqual([])
    await allow.click()
    await expect.poll(() => server.calls()).toEqual([{ text: 'hi' }])
    await expect(page.getByRole('main').getByText('echo: hi', { exact: true })).toBeAttached()
  } finally {
    await server.remove(request)
  }
})
