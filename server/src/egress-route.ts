import type { ReachVia } from '@seti/shared'
import type { Target } from './egress-answers.js'
import { ANTHROPIC_HOSTS } from './egress-anthropic.js'
import { isGitHub, openHost, type HostChecks } from './egress-hosts.js'
import { placeholderAllowed, type EgressPlaceholder } from './egress-placeholders.js'
import { ruleCovers, type EgressRule } from './egress-rules.js'
import { classifyGitHub } from './egress-writes.js'
import { writesWith } from './read-kinds.js'

/** A target with the route that let it through. */
export interface Routed extends Target {
  via: ReachVia
}

/** What decides a target's route, as the proxy holds it for one request. */
export interface RouteInputs {
  rules: readonly EgressRule[]
  placeholders: readonly EgressPlaceholder[]
  modelHosts: readonly string[]
  checks: HostChecks
}

/** The rule or connection that covers the target, by its route; null when none does. */
function ruleRoute(target: Target, { rules, placeholders }: RouteInputs): ReachVia | null {
  const rule = rules.find((each) => ruleCovers(each, target.host, target.port))
  const entry = placeholders.find((each) => placeholderAllowed(each, target.host, target.port))
  return rule?.via ?? entry?.via ?? null
}

/**
 * The route that lets the target through, or null when nothing does: the model provider, a
 * connection or MCP sign-in, AWS, ssh, or the allowlist, which names GitHub and model hosts so.
 */
export async function routeOf(target: Target, inputs: RouteInputs): Promise<ReachVia | null> {
  if (target.port === 443 && ANTHROPIC_HOSTS.includes(target.host)) {
    return 'model'
  }
  const opened = ruleRoute(target, inputs) ?? (await openHost(target, inputs.checks))
  if (opened !== 'allowlist') {
    return opened
  }
  if (isGitHub(target.host)) {
    return 'github'
  }
  return inputs.modelHosts.includes(target.host) ? 'model' : opened
}

/** Whether a rule or connection opened the route, so the proxy terminates TLS to apply it. */
export const byRule = (via: ReachVia): boolean => via === 'mcp' || via.startsWith('connection:')

/** Whether a request counts as a write: as EGR-19 reads it on GitHub, by its method elsewhere. */
export function writes(host: string, method: string | undefined, requestPath: string): boolean {
  const verb = (method ?? 'GET').toUpperCase()
  return isGitHub(host) ? !classifyGitHub(host, verb, requestPath).read : writesWith(verb)
}
