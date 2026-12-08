import type { ModCommandHandler, ModDocumentMeta, ModDocuments, ModRouteHandler, ServerModApi } from '@seti/mod-api'
import { textPadServer } from './server.js'

/** The mod's documents in memory, with the store's check of the hash a write builds on. */
function memoryDocuments() {
  const docs = new Map<string, ModDocumentMeta & { text: string }>()
  let clock = 0
  const documents: ModDocuments = {
    get: async (key) => Promise.resolve(docs.get(key) ?? null),
    list: async () => Promise.resolve([]),
    put: async (key, text, base) => {
      const current = docs.get(key)
      if (base !== undefined && (current?.hash ?? null) !== base) {
        return Promise.resolve(null)
      }
      clock += 1
      const at = new Date(Date.UTC(2026, 11, 8, 0, 0, clock)).toISOString()
      docs.set(key, { key, text, bytes: text.length, hash: `h${String(clock)}`, created_at: at, updated_at: at })
      return Promise.resolve(`h${String(clock)}`)
    },
    delete: async (key) => {
      docs.delete(key)
      return Promise.resolve()
    },
  }
  return { documents, docs }
}

/** The pad's server half on a fake mod API; `legacy` is the single pad's text from before tabs. */
export function startPad(legacy?: string) {
  const routes = new Map<string, ModRouteHandler>()
  const commands = new Map<string, ModCommandHandler>()
  const store = new Map<string, unknown>(legacy === undefined ? [] : [['text', legacy]])
  const { documents, docs } = memoryDocuments()
  const audits: unknown[][] = []
  const audit = async (...entry: unknown[]) => {
    audits.push(entry)
    return Promise.resolve()
  }
  const api = {
    storage: {
      get: async (key: string) => Promise.resolve(store.get(key)),
      set: async (key: string, value: unknown) => {
        store.set(key, value)
        return Promise.resolve()
      },
      delete: async (key: string) => {
        store.delete(key)
        return Promise.resolve()
      },
    },
    documents,
    audit,
    route: (method: string, path: string, handler: ModRouteHandler) => {
      routes.set(`${method} ${path}`, handler)
      return () => undefined
    },
    registerCommand: (id: string, handler: ModCommandHandler) => {
      commands.set(id, handler)
      return () => undefined
    },
  } as unknown as ServerModApi
  textPadServer.server(api)
  const route = (key: string) => {
    const handler = routes.get(key)
    if (handler === undefined) {
      throw new Error(`No route ${key}`)
    }
    return handler
  }
  const command = (id: string) => {
    const handler = commands.get(id)
    if (handler === undefined) {
      throw new Error(`No command ${id}`)
    }
    return handler
  }
  return { route, command, store, docs, audits }
}

/** Calls the pad's routes as the user's device does, throwing a refusal's line as `api.request`. */
export function deviceRequest(pad: ReturnType<typeof startPad>) {
  return async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const id = /^\/pads\/([^/]+)$/.exec(path)?.[1]
    const handler = pad.route(`${method} ${id === undefined ? path : '/pads/:id'}`)
    const answer = await handler({
      params: id === undefined ? {} : { id: decodeURIComponent(id) },
      query: {},
      body: body ?? null,
      caller: { source: 'user', agent: null },
    })
    if (answer.status !== undefined && answer.status !== 200) {
      throw new Error(String(answer.body))
    }
    return answer.body as T
  }
}
