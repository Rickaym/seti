import { EA_ROUTES } from '../seti-tools/route-coverage/ea.js'
import type { CoverageTable } from '../seti-tools/route-coverage/kinds.js'
import { PLATFORM_ROUTES } from '../seti-tools/route-coverage/platform.js'
import { SECURITY_ROUTES } from '../seti-tools/route-coverage/security.js'
import { TASKS_ROUTES } from '../seti-tools/route-coverage/tasks.js'

/** The principles that make a route the user's alone because it is about security. */
const SECURITY_PRINCIPLES: ReadonlySet<string> = new Set(['security', 'secrets', 'signin'])

const securityOf = (table: CoverageTable) =>
  Object.entries(table).flatMap(([route, coverage]) =>
    coverage.kind === 'user' && SECURITY_PRINCIPLES.has(coverage.principle) ? [route] : [],
  )

/**
 * Routes whose writes stay on this install, from the classification route coverage already
 * keeps: every route of the security table, and any other the user alone holds for security.
 */
const LOCAL_ROUTES: ReadonlySet<string> = new Set([
  ...Object.keys(SECURITY_ROUTES),
  ...[EA_ROUTES, PLATFORM_ROUTES, TASKS_ROUTES].flatMap(securityOf),
])

/** Whether a write to this route is about security, so its event never leaves (ANL-12). */
export const isSecurityRoute = (method: string, route: string): boolean => LOCAL_ROUTES.has(`${method} ${route}`)
