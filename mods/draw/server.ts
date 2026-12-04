import { defineMod, type ModRequest, type ModResponse } from '@seti/mod-api'
import { recoveredOf } from './drawings.js'
import manifest from './seti-mod.json' with { type: 'json' }

/** The user's own recovered drawings: the EA, agents and devices acting for them get none of it. */
function userOnly(handle: (request: ModRequest) => Promise<ModResponse>) {
  return async (request: ModRequest): Promise<ModResponse> =>
    request.caller.source === 'user'
      ? handle(request)
      : { status: 403, body: "Recovered drawings are the user's own; only the user saves them as files" }
}

/** Serves the drawings version 2.0.0 kept in Seti until the user saves each as a file. */
export const drawServer = defineMod({
  manifest,
  server: (api) => {
    const recovered = recoveredOf(api.documents)
    const idOf = (request: ModRequest) => request.params.id ?? ''
    api.route(
      'GET',
      '/recovered',
      userOnly(async () => ({ body: await recovered.list() })),
    )
    api.route(
      'GET',
      '/recovered/:id',
      userOnly(async (request) => {
        const text = await recovered.text(idOf(request))
        return text === null ? { status: 404, body: 'No such drawing' } : { body: { text } }
      }),
    )
    api.route(
      'DELETE',
      '/recovered/:id',
      userOnly(async (request) => {
        await recovered.remove(idOf(request))
        return { body: { ok: true } }
      }),
    )
  },
})
