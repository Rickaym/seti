import { defineMod, type DreamLog } from '@seti/mod-api'
import manifest from './seti-mod.json' with { type: 'json' }

const LOG_DAYS = 30
const FRICTION_DAYS = 14
const FRICTION_MAX = 30

/** What the Dreams view reads: the log, the friction ledger, and whether the view shows. */
export const dreamingServer = defineMod({
  manifest,
  server: (api) => {
    api.route('GET', '/shown', async () => ({ body: { shown: await api.dreams.shown() } }))
    api.route('GET', '/log', async ({ query }) => {
      const days = Number(query.days ?? LOG_DAYS)
      const log: DreamLog = await api.dreams.log(Number.isInteger(days) && days >= 1 && days <= 90 ? days : LOG_DAYS)
      return { body: log }
    })
    api.route('GET', '/friction', async ({ query }) => {
      const days = Number(query.days ?? FRICTION_DAYS)
      const fine = Number.isInteger(days) && days >= 1 && days <= FRICTION_MAX
      return { body: await api.dreams.friction(fine ? days : FRICTION_DAYS) }
    })
  },
})
