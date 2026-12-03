import type { APIRequestContext } from '@playwright/test'
import type { Envelope, RuntimesStatus, Task } from '@seti/shared'
import { setiPrompt } from './support/fake-claude.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { geminiKey, geminiOff } from './support/gemini.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const geminiState = async (request: APIRequestContext) =>
  (await apiData<RuntimesStatus>(request, '/runtimes')).gemini.state

async function idle(request: APIRequestContext, id: string): Promise<void> {
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('idle')
}

test('an agent at Seti control Full starts a worker on Gemini by naming a Gemini model', async ({ request }) => {
  await geminiOff(request)
  try {
    expect((await request.put('/api/runtimes/gemini', { data: { enabled: true } })).ok()).toBe(true)
    await expect.poll(async () => geminiState(request), { timeout: 30_000 }).toBe('no_key')
    await geminiKey(request)
    await expect.poll(async () => geminiState(request)).toBe('ready')

    const started = await request.post('/api/tasks', {
      data: { title: unique('Lead'), prompt: 'Say hello', sandbox: false, seti_control: 'full', workers: true },
    })
    expect(started.ok(), 'POST /api/tasks').toBe(true)
    const lead = ((await started.json()) as Envelope<Task>).data
    await idle(request, lead.id)

    const title = unique('Gemini worker')
    const call = setiPrompt('start_task', { prompt: 'Port the parser', title, model: 'gemini-4-neon' })
    expect((await request.post(`/api/tasks/${lead.id}/messages`, { data: { prompt: call } })).ok()).toBe(true)
    await idle(request, lead.id)

    const worker = async () => (await apiData<Task[]>(request, '/tasks')).find((task) => task.title === title)
    await expect.poll(async () => (await worker())?.runtime).toBe('gemini')
    expect((await worker())?.requested_model).toBe('gemini-4-neon')
  } finally {
    await geminiOff(request)
  }
})
