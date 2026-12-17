import { defineMod, type ServerModApi } from '@seti/mod-api'
import { DISMISSED_KEY, versionOf, type WhatsNewStatus } from './release-notice.js'
import manifest from './seti-mod.json' with { type: 'json' }

const FIRST_LIMIT = 200
const LIMIT_MAX = 500
const COMMIT = /^[0-9a-f]{40}$/

/** The `limit` of a changelog read, 200 without one; null when it is not 1 to 500. */
function limitOf(text: string | undefined): number | null {
  const limit = text === undefined ? FIRST_LIMIT : Number(text)
  return Number.isInteger(limit) && limit >= 1 && limit <= LIMIT_MAX ? limit : null
}

const field = (body: unknown, name: string): unknown =>
  typeof body === 'object' && body !== null ? Reflect.get(body, name) : null

const commitOf = (body: unknown): string | null => {
  const commit = field(body, 'commit')
  return typeof commit === 'string' && COMMIT.test(commit) ? commit : null
}

async function statusOf(api: ServerModApi): Promise<WhatsNewStatus> {
  const [status, dismissed] = await Promise.all([api.version.status(), api.storage.get(DISMISSED_KEY)])
  return { ...status, dismissed_release: versionOf(dismissed) }
}

/** Seti's changelog, update check and the newer release notice; notes each deploy once it runs. */
export const whatsNewServer = defineMod({
  manifest,
  server: async (api) => {
    api.route('GET', '/changelog', async ({ query }) => {
      const limit = limitOf(query.limit)
      if (limit === null) {
        return { status: 400, body: `A limit is a whole number from 1 to ${String(LIMIT_MAX)}` }
      }
      return { body: await api.version.changelog(limit) }
    })
    api.route('GET', '/status', async () => ({ body: await statusOf(api) }))
    api.route('GET', '/update', async () => ({ body: await api.version.update() }))
    api.route('POST', '/seen', async ({ body }) => {
      const commit = commitOf(body)
      if (commit === null) {
        return { status: 400, body: 'Send a full commit hash' }
      }
      await api.version.markSeen(commit)
      return { body: await statusOf(api) }
    })
    api.route('POST', '/dismiss', async ({ body }) => {
      const version = versionOf(field(body, 'version'))
      if (version === null) {
        return { status: 400, body: 'Send the release version, such as 0.4.0' }
      }
      await api.storage.set(DISMISSED_KEY, version)
      return { body: await statusOf(api) }
    })
    await api.version.start()
  },
})
