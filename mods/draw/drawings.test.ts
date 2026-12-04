import type { ModDocumentMeta, ModDocuments, ModRequest, ModRouteHandler, ServerModApi } from '@seti/mod-api'
import { describe, expect, it } from 'vitest'
import { drawingsOf } from './drawings.js'
import { emptyDrawing } from './scene.js'
import { drawServer } from './server.js'

/** The mod's documents in memory, with the store's version check and a small size limit. */
function memoryDocuments(limit = 1_000_000): ModDocuments {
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
      if (text.length > limit) {
        return Promise.reject(new Error('It is too large'))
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

describe("the user's drawings", () => {
  it('makes numbered drawings, newest first, and opens one empty', async () => {
    const drawings = drawingsOf(memoryDocuments())
    const first = await drawings.create()
    const second = await drawings.create()
    expect([first.name, second.name]).toEqual(['Drawing 1', 'Drawing 2'])
    expect((await drawings.list()).map((card) => card.name)).toEqual(['Drawing 2', 'Drawing 1'])
    expect(await drawings.open(first.id)).toMatchObject({ name: 'Drawing 1', text: emptyDrawing() })
  })

  it('saves over the version it opened, and not over a newer one', async () => {
    const drawings = drawingsOf(memoryDocuments())
    const { id } = await drawings.create({ name: 'Flow' })
    const opened = await drawings.open(id)
    const saved = await drawings.save(id, '{"elements":[1]}', opened?.hash ?? null, 'data:image/png;base64,AAAA')
    expect(saved.hash).not.toBeNull()
    expect((await drawings.save(id, '{"elements":[2]}', opened?.hash ?? null)).hash).toBeNull()
    expect((await drawings.list())[0]?.preview).toBe('data:image/png;base64,AAAA')
  })

  it('renames, duplicates and deletes, and refuses an empty name', async () => {
    const drawings = drawingsOf(memoryDocuments())
    const { id } = await drawings.create({ name: 'Flow', text: '{"elements":[]}' })
    expect(await drawings.rename(id, '  Payments \n flow ')).toBe(true)
    expect(await drawings.rename(id, '   ')).toBe(false)
    const copy = await drawings.copy(id)
    expect(copy?.name).toBe('Payments flow copy')
    expect((await drawings.open(copy?.id ?? ''))?.text).toBe('{"elements":[]}')
    await drawings.remove(id)
    expect(await drawings.open(id)).toBeNull()
    expect((await drawings.list()).map((card) => card.name)).toEqual(['Payments flow copy'])
  })

  it('says why a drawing over the limit is not saved, and keeps the last saved one', async () => {
    const drawings = drawingsOf(memoryDocuments(400))
    const { id } = await drawings.create({ name: 'Big' })
    const opened = await drawings.open(id)
    await expect(drawings.save(id, 'x'.repeat(401), opened?.hash ?? null)).rejects.toThrow('It is too large')
    expect((await drawings.open(id))?.text).toBe(emptyDrawing())
  })
})

describe('who reaches the drawings', () => {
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
    expect(await call('GET /drawings', { source: 'user', agent: null })).toEqual({ body: [] })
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
