import { describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { EA_AUTH } from '../test-auth.js'
import { EA_ROUTES } from './route-coverage/ea.js'
import type { Coverage } from './route-coverage/kinds.js'
import { PLATFORM_ROUTES } from './route-coverage/platform.js'
import { SECURITY_ROUTES } from './route-coverage/security.js'
import { TASKS_ROUTES } from './route-coverage/tasks.js'

const ROUTES: Readonly<Record<string, Coverage>> = {
  ...EA_ROUTES,
  ...TASKS_ROUTES,
  ...SECURITY_ROUTES,
  ...PLATFORM_ROUTES,
}

/** Paths whose writes change plugins, mods, the sandbox, credentials or what one agent reaches. */
const SECURITY_PATH = new RegExp(
  '^/api/(plugins|mod-admin|sandbox|credentials|connections|secrets|ssh|permissions)(/|$)|' +
    '^/api/tasks/:id/(permissions|hosts|refused-hosts|change-requests|folders|access/reset)(/|$)',
)

/** Writes there the EA may make because they only narrow; widening is refused in the function. */
const EA_NARROWS: Readonly<Record<string, string>> = {
  'DELETE /api/plugins/defaults/:id': 'Removing a default plugin only takes it away from new agents.',
  'PATCH /api/plugins/defaults/:id': 'The EA may turn a default plugin off; setDefaultPluginEnabled refuses on.',
}

/** User-only routes that validate or find the agent before their function refuses the EA. */
const REFUSED_AFTER_VALIDATION = new Set([
  'DELETE /api/mod-admin/bisect',
  'POST /api/mod-admin/bisect',
  'POST /api/mod-admin/bisect/answer',
  'POST /api/mod-admin/bisect/keep',
  'POST /api/mod-admin/dev',
  'POST /api/mod-admin/install',
  'POST /api/mod-admin/mods/:id/rollback',
  'POST /api/mod-admin/mods/:id/uninstall',
  'POST /api/mod-admin/mods/:id/update/apply',
  'GET /api/mod-admin/mods/:id/update/changelog',
  'POST /api/mod-admin/mods/:id/update/check',
  'GET /api/mod-admin/mods/:id/update/diff',
  'POST /api/mod-admin/mods/:id/update/skip',
  'POST /api/mod-admin/preview',
  'POST /api/mod-asks/:id',
  'PUT /api/mod-admin/dev-mode',
  'PUT /api/mods',
  'POST /api/storage/docker/prune',
  'POST /api/storage/orphans/remove',
  'PUT /api/storage/schedule',
  'PUT /api/storage/agents/:id/nightly',
  'PUT /api/storage/workspaces/:id/nightly',
  'PATCH /api/settings-doc',
  'DELETE /api/tasks/:id/folders',
  'POST /api/tasks/:id/folders',
  'GET /api/permissions/rules/coverage',
  'GET /api/tasks/:id/permissions/rules/coverage',
  'PUT /api/ea/settings/inbox-relays',
  'PUT /api/ea/settings/pass-tasks-on',
  'POST /api/tasks/:id/messages',
  'POST /api/tasks/:id/shell/stop',
  'POST /api/tasks/:id/access/reset',
])

const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const split = (route: string) => {
  const [method = '', path = ''] = route.split(' ')
  return { method, path }
}

describe('user-only routes', () => {
  it("declare every write to plugins, mods, the sandbox or security settings as the user's", () => {
    const security = Object.keys(ROUTES).filter((route) => {
      const { method, path } = split(route)
      return WRITES.has(method) && SECURITY_PATH.test(path)
    })
    expect(security.length).toBeGreaterThan(79)
    const open = security.filter((route) => ROUTES[route]?.kind !== 'user' && !(route in EA_NARROWS))
    expect(open, 'Declare it user() and guard it, or list why the EA may make it in EA_NARROWS').toEqual([])
    expect(Object.keys(EA_NARROWS).filter((route) => !security.includes(route))).toEqual([])
  })

  it('refuse the EA before they read the request, unless listed as refused in the function', async () => {
    const app = createApp()
    const userOnly = Object.entries(ROUTES).filter(([, coverage]) => coverage.kind === 'user')
    const reached: string[] = []
    for (const [route] of userOnly.filter(([name]) => !REFUSED_AFTER_VALIDATION.has(name))) {
      const { method, path } = split(route)
      const res = await app.request(path.replace(/:\w+/g, 'x'), {
        method,
        headers: { host: 'localhost', 'content-type': 'application/json', ...EA_AUTH },
        ...(WRITES.has(method) ? { body: '{}' } : {}),
      })
      if (res.status !== 403) {
        reached.push(`${route} answered ${String(res.status)}`)
      }
    }
    expect(reached).toEqual([])
    const unknown = [...REFUSED_AFTER_VALIDATION].filter((route) => ROUTES[route]?.kind !== 'user')
    expect(unknown).toEqual([])
  })
})
