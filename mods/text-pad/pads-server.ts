import type { ModRequest, ModResponse, ServerModApi } from '@seti/mod-api'
import { FIRST_PAD, movedTo, nameProblem, nextName, padNamed, padsOf, type PadTab } from './pad-index.js'
import { PAD_MAX, PADS_MAX, padTooLong } from './pad-text.js'

const INDEX = 'pads'
/** Where the single pad of versions before 1.4.0 kept its text. */
const LEGACY = 'text'

const docKey = (id: string) => `pad/${id}`

export const TOO_LONG = `A pad holds at most ${PAD_MAX.toLocaleString('en')} characters`
const TOO_MANY = `${String(PADS_MAX)} pads is the most there can be; close one to add another`

export class Refused extends Error {
  readonly status: 400 | 403 | 404 | 409 | 422

  constructor(status: 400 | 403 | 404 | 409 | 422, message: string) {
    super(message)
    this.status = status
  }
}

/** The single pad's text becomes the first pad; a pad written already is never overwritten. */
async function migrate(api: ServerModApi): Promise<PadTab[]> {
  const legacy = await api.storage.get(LEGACY)
  await api.documents.put(docKey(FIRST_PAD.id), typeof legacy === 'string' ? legacy : '', null)
  const pads = [FIRST_PAD]
  await api.storage.set(INDEX, pads)
  await api.storage.delete(LEGACY)
  return pads
}

/** The pads in their tab order; the first read after an upgrade moves the single pad in. */
export async function padList(api: ServerModApi): Promise<PadTab[]> {
  return padsOf(await api.storage.get(INDEX)) ?? migrate(api)
}

export async function padText(api: ServerModApi, id: string): Promise<string> {
  return (await api.documents.get(docKey(id)))?.text ?? ''
}

export async function writePad(api: ServerModApi, id: string, text: string): Promise<void> {
  if (padTooLong(text)) {
    throw new Refused(422, TOO_LONG)
  }
  await api.documents.put(docKey(id), text)
}

const field = (body: unknown, name: string): unknown =>
  typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[name] : undefined

function nameOf(pads: readonly PadTab[], sent: unknown, self?: string): string {
  if (typeof sent !== 'string') {
    throw new Refused(400, 'Send the name as a string')
  }
  const problem = nameProblem(pads, sent, self)
  if (problem !== null) {
    const taken = padNamed(pads, sent)
    throw new Refused(taken !== undefined && taken.id !== self ? 409 : 400, problem)
  }
  return sent.trim()
}

function placeOf(sent: unknown, fallback: number): number {
  if (sent === undefined) {
    return fallback
  }
  if (typeof sent !== 'number' || !Number.isInteger(sent)) {
    throw new Refused(400, 'Send the place as a whole number')
  }
  return sent
}

function known(pads: readonly PadTab[], id: string | undefined): PadTab {
  const pad = pads.find((one) => one.id === id)
  if (pad === undefined) {
    throw new Refused(404, 'That pad is gone')
  }
  return pad
}

/** Adds a pad, at `at` with its text when Undo brings a closed one back. */
async function add(api: ServerModApi, body: unknown) {
  const pads = await padList(api)
  if (pads.length >= PADS_MAX) {
    throw new Refused(422, TOO_MANY)
  }
  const name = field(body, 'name') === undefined ? nextName(pads) : nameOf(pads, field(body, 'name'))
  const text = field(body, 'text') ?? ''
  if (typeof text !== 'string') {
    throw new Refused(400, 'Send the text as a string')
  }
  const pad = { id: `pd_${globalThis.crypto.randomUUID().slice(0, 13)}`, name }
  await writePad(api, pad.id, text)
  const next = movedTo([...pads, pad], pad.id, placeOf(field(body, 'at'), pads.length))
  await api.storage.set(INDEX, next)
  await api.audit('pad-added', 'Added a pad', { id: pad.id })
  return { pad, pads: next }
}

/** Renames a pad, moves it to another place, or both. */
async function change(api: ServerModApi, id: string | undefined, body: unknown) {
  const pads = await padList(api)
  const pad = known(pads, id)
  const sentName = field(body, 'name')
  const name = sentName === undefined ? pad.name : nameOf(pads, sentName, pad.id)
  const renamed = pads.map((one) => (one.id === pad.id ? { ...one, name } : one))
  const next = movedTo(renamed, pad.id, placeOf(field(body, 'at'), pads.indexOf(pad)))
  await api.storage.set(INDEX, next)
  await api.audit('pad-changed', 'Renamed or moved a pad', { id: pad.id })
  return { pads: next }
}

/** Deletes a pad and answers what Undo needs to bring it back; the last pad always stays. */
async function remove(api: ServerModApi, id: string | undefined) {
  const pads = await padList(api)
  const pad = known(pads, id)
  if (pads.length === 1) {
    throw new Refused(409, 'There is always one pad; this is the last')
  }
  const text = await padText(api, pad.id)
  const next = pads.filter((one) => one.id !== pad.id)
  await api.storage.set(INDEX, next)
  await api.documents.delete(docKey(pad.id))
  await api.audit('pad-deleted', 'Deleted a pad', { id: pad.id })
  return { pads: next, deleted: { name: pad.name, text, at: pads.indexOf(pad) } }
}

const ONLY_USER = 'Only the user changes pads here; the EA reads them and adds lines with Read pad and Add to pad'

/** Answers a route, turning a refusal into its status and line; `userOnly` keeps out the EA too. */
const answer =
  (userOnly: boolean, handle: (request: ModRequest) => Promise<unknown>) =>
  async (request: ModRequest): Promise<ModResponse> => {
    try {
      if (request.caller.source === 'agent') {
        throw new Refused(403, 'Agents do not read or change the pad')
      }
      if (userOnly && request.caller.source !== 'user') {
        throw new Refused(403, ONLY_USER)
      }
      return { body: await handle(request) }
    } catch (e) {
      if (e instanceof Refused) {
        return { status: e.status, body: e.message }
      }
      throw e
    }
  }

/** The pads' routes: the list, each pad's text, and adding, renaming, moving and closing pads. */
export function padRoutes(api: ServerModApi): void {
  api.route(
    'GET',
    '/pads',
    answer(false, async () => ({ pads: await padList(api) })),
  )
  api.route(
    'POST',
    '/pads',
    answer(true, async ({ body }) => add(api, body)),
  )
  api.route(
    'GET',
    '/pads/:id',
    answer(false, async ({ params }) => {
      const pad = known(await padList(api), params.id)
      return { text: await padText(api, pad.id) }
    }),
  )
  api.route(
    'PUT',
    '/pads/:id',
    answer(true, async ({ params, body }) => {
      const pad = known(await padList(api), params.id)
      const text = field(body, 'text')
      if (typeof text !== 'string') {
        throw new Refused(400, 'Send the pad as { "text": "..." }')
      }
      await writePad(api, pad.id, text)
      return { text }
    }),
  )
  api.route(
    'PATCH',
    '/pads/:id',
    answer(true, async ({ params, body }) => change(api, params.id, body)),
  )
  api.route(
    'DELETE',
    '/pads/:id',
    answer(true, async ({ params }) => remove(api, params.id)),
  )
}
