import { z } from 'zod'
import type { ModContributions } from './mod-contributions.js'

/** Why the EA cannot do what a command or route offers, such as "the layout of one browser". */
export const eaReason = z.string().trim().min(1).max(200).optional()

/** Where a person runs a command; each also needs a way for the EA, or a reason it has none. */
const USER_SURFACES = ['palette', 'agentHeader', 'agentMenu', 'terminalBar', 'modPage', 'view'] as const

type Reach = Pick<ModContributions, 'commands' | 'routes'>

/**
 * Why a route's `command` makes the manifest invalid: it names no command of the mod, or the
 * route is only the user's, so no command may do the same for the EA. Undefined when none does.
 */
export function routeCommandProblem({ commands, routes }: Reach): string | undefined {
  const ids = new Set(commands.map((command) => command.id))
  const route = routes.find((entry) => entry.command !== undefined && !ids.has(entry.command))
  if (route !== undefined) {
    return `The route ${route.method} ${route.path} names no command ${route.command ?? ''}`
  }
  const mine = routes.find((entry) => entry.userOnly && entry.command !== undefined)
  return mine === undefined
    ? undefined
    : `The route ${mine.method} ${mine.path} is only the user's, so it names no command for the EA`
}

/** What a route lacks to say how the EA reaches it, or why not; null when it says enough. */
function routeWarning(route: Reach['routes'][number], forEa: ReadonlySet<string>): string | null {
  const key = `${route.method} ${route.path}`
  if (route.eaReason !== undefined) {
    return null
  }
  if (route.userOnly) {
    return `The route ${key} is only the user's: say why the EA and agents never reach it, in eaReason`
  }
  if (route.method === 'GET') {
    return null
  }
  if (route.command === undefined) {
    return `The route ${key} names no command that does the same for the EA: set command, or say why in eaReason`
  }
  return forEa.has(route.command)
    ? null
    : `The route ${key} names the command ${route.command}, which is not offered to the EA`
}

/**
 * What a person can do through the mod that the EA cannot, with no reason given. Seti writes each
 * to the mod's log when it starts the mod; mod API 2.0 will refuse such a manifest.
 */
export function modEaReachWarnings({ commands, routes }: Reach): string[] {
  const forEa = new Set(commands.filter((command) => command.for.includes('ea')).map((command) => command.id))
  const warnings: string[] = []
  for (const command of commands) {
    const surface = USER_SURFACES.find((place) => command.for.includes(place))
    if (surface !== undefined && !forEa.has(command.id) && command.eaReason === undefined) {
      warnings.push(
        `The command ${command.id} is offered on the ${surface} but not to the EA: add "ea" to its for, or say why in eaReason`,
      )
    }
  }
  for (const route of routes) {
    const warning = routeWarning(route, forEa)
    if (warning !== null) {
      warnings.push(warning)
    }
  }
  return warnings
}
