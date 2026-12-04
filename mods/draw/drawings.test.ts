import type { ModDocumentMeta, ModDocuments, ModRequest, ModRouteHandler, ServerModApi } from '@seti/mod-api'
import { describe, expect, it } from 'vitest'
import { recoveredOf } from './drawings.js'
import { drawServer } from './server.js'

/** The mod's documents in memory, with the store's version check. */
function memoryDocuments(): ModDocuments {
  const docs = new Map<string, ModDocumentMeta & { text: string }>()
  let clock = 0
  return {
    get: async (key) => Promise.resolve(docs.get(key) ?? null),
    list: async (prefix = '') =>
      Promise.resolve(
        [...docs.values()]
          .filter((doc) => doc.key.startsWith(prefix))
          .toSorted((a, b) => b.updated_at.localeCompare(a.updated_at))
          .map(({ text: _text, ...meta }) => meta),
      ),
    put: async (key, text, base) => {
      const current = docs.get(key)
      if (base !== undefined && (current?.hash ?? null) !== base) {
        return Promise.resolve(null)
      }
      clock += 1
      const at = new Date(Date.UTC(2026, 11, 4, 0, 0, clock)).toISOString()
      const hash = `h${String(clock)}`
      docs.set(key, { key, text, bytes: text.length, hash, created_at: current?.created_at ?? at, updated_at: at })
      return Promise.resolve(hash)
    },
    delete: async (key) => {
      docs.delete(key)
      return Promise.resolve()
    },
  }
}

describe('drawings the 2.0.0 list kept', () => {
  it('lists each with its name, newest first, gives its text and forgets it once saved', async () => {
    const docs = memoryDocuments()
    await docs.put('scene/a', '{"elements":["a"]}')
    await docs.put('card/a', JSON.stringify({ name: 'Payments', preview: null }))
    await docs.put('scene/b', '{"elements":["b"]}')
    await docs.put('card/b', 'not json')
    const recovered = recoveredOf(docs)
    expect((await recovered.list()).map(({ id, name }) => ({ id, name }))).toEqual([
      { id: 'b', name: 'Drawing' },
      { id: 'a', name: 'Payments' },
    ])
    expect(await recovered.text('a')).toBe('{"elements":["a"]}')
    await recovered.remove('a')
    expect(await recovered.text('a')).toBeNull()
    expect((await recovered.list()).map((drawing) => drawing.id)).toEqual(['b'])
  })
})

describe('who reaches the recovered drawings', () => {
  const routes = new Map<string, ModRouteHandler>()
  drawServer.server({
    documents: memoryDocuments(),
    route: (method: string, path: string, handler: ModRouteHandler) => {
      routes.set(`${method} ${path}`, handler)
      return () => undefined
    },
  } as unknown as ServerModApi)
  const call = async (key: string, caller: ModRequest['caller'], body: unknown = null, params = {}) => {
    const handler = routes.get(key)
    if (handler === undefined) {
      throw new Error(`No route ${key}`)
    }
    return handler({ caller, body, params } as unknown as ModRequest)
  }

  it('answers the user, and refuses the EA and agents every route', async () => {
    expect(await call('GET /recovered', { source: 'user', agent: null })).toEqual({ body: [] })
    for (const key of routes.keys()) {
      for (const caller of [
        { source: 'ea', agent: null },
        { source: 'agent', agent: 't1' },
      ] as const) {
        expect((await call(key, caller, {}, { id: 'x' })).status).toBe(403)
      }
    }
  })
})
