import { randomUUID } from 'node:crypto'
import type { ConversationSearchResult } from '@seti/shared'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { asAgent, asMod } from './access.js'
import { createApp } from './app.js'
import { messages, tasks } from './db.js'
import { HttpError } from './http.js'
import { searchRoutes } from './routes/search.js'
import { setiToolNamed } from './seti-tools/catalog.js'
import { userApi } from './test-api.js'
import { EA_AUTH } from './test-auth.js'

const app = createApp()
const { send } = userApi(app)
const NEEDLE = 'pomegranate'

const speaker = randomUUID()
await tasks.insert({
  id: speaker,
  title: 'Speaker',
  repo_id: null,
  cwd: '/tmp',
  worktree: false,
  pr_urls: [],
  seti_control: 'full',
})
await messages.insert(speaker, { kind: 'prompt', payload: { text: `the ${NEEDLE} rollout is done` } }, [])

/** The search routes alone, answering a refusal with its status as the app does. */
const routes = new Hono()
  .route('/', searchRoutes)
  .onError((e, c) => c.text(e.message, e instanceof HttpError ? e.status : 500))

describe('who searches across agents', () => {
  it('lets the user search every agent', async () => {
    const user = await send<ConversationSearchResult>('GET', `/search?q=${NEEDLE}`)
    expect(user.data.hits.map((hit) => hit.task_id)).toEqual([speaker])
  })

  it('refuses the EA for now', async () => {
    const ea = await send('GET', `/search?q=${NEEDLE}`, undefined, EA_AUTH)
    expect(ea.status).toBe(403)
  })

  it('refuses an agent at any level, and gives agents no tool for it', async () => {
    const full = await tasks.get(speaker)
    if (full === undefined) {
      throw new Error('the agent was not stored')
    }
    const res = await asAgent(full, async () => routes.request(`/?q=${NEEDLE}`))
    expect(res.status).toBe(403)
    expect(await res.text()).not.toContain(NEEDLE)
    expect(Object.keys(setiToolNamed('search_seti').input)).not.toContain('conversations')
  })

  it('refuses mods', async () => {
    const res = await asMod({ id: 'coder', grants: ['tasks.read'] }, async () => routes.request(`/?q=${NEEDLE}`))
    expect(res.status).toBe(403)
    expect(await res.text()).toContain('Mods cannot')
  })
})
