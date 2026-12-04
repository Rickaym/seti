import { defineMod, type ModRequest, type ModResponse, type ServerModApi } from '@seti/mod-api'
import { drawingsOf, type DrawingStart } from './drawings.js'
import manifest from './seti-mod.json' with { type: 'json' }

type Drawings = ReturnType<typeof drawingsOf>

const NOT_FOUND: ModResponse = { status: 404, body: 'No such drawing' }

const field = (body: unknown, name: string): unknown =>
  typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[name] : undefined

const text = (body: unknown, name: string): string | undefined => {
  const value = field(body, name)
  return typeof value === 'string' ? value : undefined
}

const idOf = (request: ModRequest) => request.params.id ?? ''

/** Drawings are the user's own: the EA, agents and devices acting for them get none of it. */
function userOnly(handle: (request: ModRequest) => Promise<ModResponse>) {
  return async (request: ModRequest): Promise<ModResponse> =>
    request.caller.source === 'user'
      ? handle(request)
      : { status: 403, body: "Drawings are the user's own; only the user opens and changes them" }
}

function start(body: unknown): DrawingStart {
  const preview = field(body, 'preview')
  return {
    name: text(body, 'name'),
    text: text(body, 'text'),
    preview: typeof preview === 'string' ? preview : null,
  }
}

function routes(api: ServerModApi, drawings: Drawings): void {
  api.route(
    'GET',
    '/drawings',
    userOnly(async () => ({ body: await drawings.list() })),
  )
  api.route(
    'POST',
    '/drawings',
    userOnly(async ({ body }) => ({ body: await drawings.create(start(body)) })),
  )
  api.route(
    'GET',
    '/drawings/:id',
    userOnly(async (request) => {
      const found = await drawings.open(idOf(request))
      return found === null ? NOT_FOUND : { body: found }
    }),
  )
  api.route(
    'PUT',
    '/drawings/:id',
    userOnly(async (request) => {
      const scene = text(request.body, 'text')
      const base = field(request.body, 'base')
      if (scene === undefined || (typeof base !== 'string' && base !== null)) {
        return { status: 400, body: 'Send the drawing as { "text": "...", "base": "<hash>" }' }
      }
      const preview = field(request.body, 'preview')
      return { body: await drawings.save(idOf(request), scene, base, typeof preview === 'string' ? preview : null) }
    }),
  )
  api.route(
    'PATCH',
    '/drawings/:id',
    userOnly(async (request) =>
      (await drawings.rename(idOf(request), text(request.body, 'name') ?? ''))
        ? { body: { ok: true } }
        : { status: 400, body: 'Give the drawing a name, on one line' },
    ),
  )
  api.route(
    'POST',
    '/drawings/:id/copy',
    userOnly(async (request) => {
      const made = await drawings.copy(idOf(request))
      return made === null ? NOT_FOUND : { body: made }
    }),
  )
  api.route(
    'DELETE',
    '/drawings/:id',
    userOnly(async (request) => {
      await drawings.remove(idOf(request))
      return { body: { ok: true } }
    }),
  )
}

/** Keeps the user's drawings in the mod's documents, for the user's devices alone. */
export const drawServer = defineMod({
  manifest,
  server: (api) => {
    routes(api, drawingsOf(api.documents))
  },
})
