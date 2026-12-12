import type { OutgoingHttpHeaders } from 'node:http'
import { hostMatches, type ReachVia } from '@seti/shared'
import { noValue } from './egress-answers.js'

/**
 * A header the egress proxy sets on a task's HTTPS requests to some hosts, after dropping
 * whatever the sandbox sent under that name. Profile rules and host MCP sign-ins both take this
 * form, so one place decides which credential goes to which host for which task.
 */
export interface EgressRule {
  /** Exact host names or *.suffix patterns. */
  hosts: readonly string[]
  port: number
  /** Lowercase header name. */
  header: string
  /** Where the value comes from, as the agent is told; never the value. */
  source: string
  /** The route requests on its hosts count under: its connection, or an MCP sign-in. */
  via: ReachVia
  /** The header value for a request, null when the rule has none, or the sign-in that expired. */
  value: (url: URL) => Promise<string | null | SignInExpired>
  /** A fresh value after the upstream answered 401 to `refused`; absent when it cannot renew. */
  renew?: (url: URL, refused: string) => Promise<string | null>
}

/** The host's sign-in to the named MCP server, whose token the rule adds, can no longer be used. */
interface SignInExpired {
  expired: string
}

export const ruleCovers = (rule: EgressRule, host: string, port: number) =>
  rule.port === port && rule.hosts.some((pattern) => hostMatches(pattern, host))

/** Host names the sandbox CA must sign for these rules; *.example.com needs example.com. */
export const ruleCaHosts = (rules: readonly { hosts: readonly string[] }[]) => [
  ...new Set(rules.flatMap((rule) => rule.hosts.map((pattern) => pattern.replace(/^\*\./, '')))),
]

/** A header value a rule set on a request. */
export interface Applied {
  rule: EgressRule
  value: string
}

/**
 * The headers with each matching rule's header set, first rule first, and the values it sent. A
 * rule with no value for the request drops the sandbox's header, unless `keepOwn` (the host is on
 * the task's own allowlist, so the sandbox may send its own credential there). `expired` names
 * the first sign-in a rule found expired, which the proxy answers instead of sending the request.
 */
export async function applyRules(
  rules: readonly EgressRule[],
  url: URL | null,
  sent: OutgoingHttpHeaders,
  keepOwn = false,
): Promise<{ headers: OutgoingHttpHeaders; applied: Applied[]; expired: string | null }> {
  const headers: OutgoingHttpHeaders = { ...sent }
  const applied: Applied[] = []
  const set = new Set<string>()
  let expired: string | null = null
  for (const rule of rules) {
    const found = url === null || set.has(rule.header) ? null : await rule.value(url).catch(noValue)
    const value = typeof found === 'string' ? found : null
    if (found !== null && typeof found === 'object') {
      expired ??= found.expired
    }
    if (value !== null) {
      headers[rule.header] = value
      set.add(rule.header)
      applied.push({ rule, value })
    } else if (!keepOwn && !set.has(rule.header)) {
      Reflect.deleteProperty(headers, rule.header)
    }
  }
  return { headers, applied, expired }
}
