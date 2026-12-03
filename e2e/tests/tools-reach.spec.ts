import type { Task } from '@seti/shared'
import { SESSION_PROMPT } from './support/fake-claude.js'
import { SERVERS_PROMPT } from './support/fake-mcp-servers.js'
import { apiData, expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { startSessionAgent, startWorkingAgent, transcript } from './support/restart.js'
import { offServer, removeServer, switchOn } from './support/tools-reach.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('a server turned on mid-conversation reaches the idle agent, which keeps its conversation', async ({
  page,
  request,
}) => {
  const name = await offServer(request, 'reach')
  try {
    const { id, session } = await startSessionAgent(request)
    await page.goto(`/#agents/${id}`)
    await expect(transcript(page)).toContainText(`Session ${session}, resumed none`)
    await switchOn(page, name)
    await expect(transcript(page)).toContainText(`Restarted to load ${name}; conversation kept`)

    const reply = page.getByRole('main').getByRole('combobox', { name: 'Reply' })
    await reply.fill(`Tell me ${SERVERS_PROMPT}, and ${SESSION_PROMPT}`)
    await reply.press('Enter')
    await expect(transcript(page)).toContainText(name)
    await expect(transcript(page)).toContainText(`Session ${session}, resumed ${session}`)
    expect((await apiData<Task>(request, `/tasks/${id}`)).session_id).toBe(session)
  } finally {
    await removeServer(request, name)
  }
})

test('a server that fails to connect says why in the chat', async ({ page, request }) => {
  const name = await offServer(request, 'broken')
  try {
    const { id } = await startSessionAgent(request)
    await page.goto(`/#agents/${id}`)
    await switchOn(page, name)
    await expect(transcript(page)).toContainText(
      `Restarted to load ${name}; conversation kept. ${name} did not connect`,
    )
  } finally {
    await removeServer(request, name)
  }
})

test('a working agent gets the server once its turn ends, never mid-turn', async ({ page, request }) => {
  const name = await offServer(request, 'reach')
  try {
    const id = await startWorkingAgent(request)
    await page.goto(`/#agents/${id}`)
    await expect(transcript(page)).toContainText('Working on it.')
    await switchOn(page, name)
    // eslint-disable-next-line sonarjs/no-fixed-wait-in-tests -- no event marks a reload that must not happen
    await page.waitForTimeout(4000)
    await expect(transcript(page)).not.toContainText(`Restarted to load ${name}`)
    expect((await apiData<Task>(request, `/tasks/${id}`)).status).toBe('running')

    expect((await request.post(`/api/tasks/${id}/stop`, { data: {} })).ok()).toBe(true)
    await expect(transcript(page)).toContainText(`Restarted to load ${name}; conversation kept`)
  } finally {
    await removeServer(request, name)
  }
})
