import { randomUUID } from 'node:crypto'
import type { ConversationSearchResult, SetiControlLevel } from '@seti/shared'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { asAgent, asMod } from './access.js'
import { createApp } from './app.js'
import { messages, tasks } from './db.js'
import { HttpError } from './http.js'
import { searchRoutes } from './routes/search.js'
import { callSessionTool } from './session-tools.js'
import { toolsFor } from './seti-tools/levels.js'
import { permissionRules } from './store/permissions.js'
import { userApi } from './test-api.js'
import { EA_AUTH } from './test-auth.js'
import { withBundledMods } from './test-mods.js'

const app = createApp()
withBundledMods()
const { send } = userApi(app)
const NEEDLE = 'pomegranate'

async function agent(level: SetiControlLevel, said?: string): Promise<string> {
  const id = randomUUID()
  await tasks.insert({
    id,
    title: `Agent ${level}`,
    repo_id: null,
    cwd: '/tmp',
    worktree: false,
    pr_urls: [],
    seti_control: level,
  })
  if (said !== undefined) {
    await messages.insert(id, { kind: 'prompt', payload: { text: said } }, [])
  }
  return id
}

const speaker = await agent('off', `the ${NEEDLE} rollout is done`)

/** Calls search_seti for its conversations as the runtime's session does, through the gate. */
async function viaGate(caller: string) {
  await permissionRules.add(caller, 'allow', 'mcp__seti__search_seti')
  const answer = await callSessionTool(
    caller,
    { server: 'seti', tool: 'search_seti', args: { query: NEEDLE, conversations: true } },
    new AbortController().signal,
  )
  const result = answer.result as { content?: { text?: string }[]; isError?: boolean }
  return { text: (result.content ?? []).map((block) => block.text ?? '').join(''), isError: result.isError === true }
}

describe('who searches across agents', () => {
  it('lets the user and the EA search every agent', async () => {
    const user = await send<ConversationSearchResult>('GET', `/search?q=${NEEDLE}`)
    expect(user.data.hits.map((hit) => hit.task_id)).toEqual([speaker])
    const ea = await send<ConversationSearchResult>('GET', `/search?q=${NEEDLE}`, undefined, EA_AUTH)
    expect(ea.status).toBe(200)
    expect(ea.data.hits.map((hit) => hit.task_id)).toEqual([speaker])
  })

  it('gives the search to agents only at Full, where they already read every transcript', async () => {
    for (const level of ['off', 'self'] as const) {
      expect(toolsFor(level).some((tool) => tool.name === 'search_seti')).toBe(false)
      const refused = await viaGate(await agent(level))
      expect(refused.isError, level).toBe(true)
      expect(refused.text, level).not.toContain(speaker)
    }
    expect(toolsFor('full').some((tool) => tool.name === 'search_seti')).toBe(true)
    const full = await viaGate(await agent('full'))
    expect(full.isError).toBe(false)
    expect(full.text).toContain(speaker)
  })

  it('keeps an agent below Full to what it reaches, should the route be called for it', async () => {
    const self = await tasks.get(await agent('self'))
    if (self === undefined) {
      throw new Error('the agent was not stored')
    }
    const routes = new Hono().route('/', searchRoutes)
    const res = await asAgent(self, async () => routes.request(`/?q=${NEEDLE}`))
    expect(((await res.json()) as { data: ConversationSearchResult }).data.hits).toEqual([])
  })

  it('refuses mods, which have no transcript search in their API', async () => {
    const routes = new Hono()
      .route('/', searchRoutes)
      .onError((e, c) => c.text(e.message, e instanceof HttpError ? e.status : 500))
    const mod = { id: 'coder', grants: ['tasks.read' as const] }
    const res = await asMod(mod, async () => routes.request(`/?q=${NEEDLE}`))
    expect(res.status).toBe(403)
    expect(await res.text()).toContain('Mods cannot')
  })
})
