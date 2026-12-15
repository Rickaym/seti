import { defineMod } from '@seti/mod-api'
import manifest from './seti-mod.json' with { type: 'json' }

const COUNT = 'count'
const VISITS = 'visits'

const countOf = (value: unknown) => (typeof value === 'number' ? value : 0)

/**
 * Greets with its setting, keeps a count in its own storage, answers its two commands, reads a
 * day of the user's calendar and what plays through a held sign-in, and counts the user's own
 * visits on a route only the user reaches.
 */
export const sampleServer = defineMod({
  manifest,
  server: (api) => {
    api.route('GET', '/hello', async () => {
      const settings = await api.settings.get()
      const greeting = typeof settings.greeting === 'string' ? settings.greeting : ''
      return { body: { text: settings.loud === true ? greeting.toUpperCase() : greeting } }
    })
    const count = async () => {
      const next = countOf(await api.storage.get(COUNT)) + 1
      await api.storage.set(COUNT, next)
      await api.audit('counted', `The sample counted to ${String(next)}`, { count: next })
      return next
    }
    api.route('POST', '/count', async () => ({ body: { count: await count() } }))
    api.route('GET', '/agenda', async () => ({
      body: await api.mcp.call('google-calendar', 'list_events', { days: 1 }),
    }))
    api.route('GET', '/tunes', async () => ({ body: await api.oauth.read('tunes', '/v1/now', { types: 'song' }) }))
    api.route('POST', '/mine', async () => {
      const visits = countOf(await api.storage.get(VISITS)) + 1
      await api.storage.set(VISITS, visits)
      return { body: { visits } }
    })
    api.registerCommand('count', async () => {
      const next = await count()
      return { count: next, text: `The sample counted to ${String(next)}` }
    })
    api.registerCommand('wave', async ({ args, caller }) => {
      const note = typeof args.note === 'string' && args.note !== '' ? `: ${args.note}` : ''
      return Promise.resolve(`The sample waved at ${String(args.task)} for the ${caller.source}${note}`)
    })
  },
})
