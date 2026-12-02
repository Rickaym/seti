import type { OutgoingHttpHeaders } from 'node:http'
import { urlAllowed } from '@seti/shared'
import { unlessLate, type Target } from './egress-answers.js'
import {
  ANTHROPIC_HOSTS,
  builtinCredential,
  type EgressCredentials,
  injectCredentials,
  isGitHub,
  withoutHopByHop,
} from './egress-hosts.js'
import type { Keyed } from './egress-placeholders.js'
import { applyRules, type Applied, type EgressRule } from './egress-rules.js'

/** A request as it leaves the proxy, or the sign-in that expired so it must not leave. */
export interface Outgoing {
  headers: OutgoingHttpHeaders
  applied: Applied[]
  url: URL | null
  expired: string | null
}

interface Sources {
  credentials: EgressCredentials
  allowed: () => Promise<readonly string[]>
  rules: readonly EgressRule[]
}

/** Seti's own token on its hosts, else the task's connection headers; null without Claude's. */
export async function outgoingRequest(target: Target, keyed: Keyed, sources: Sources): Promise<Outgoing | null> {
  const builtin = ANTHROPIC_HOSTS.includes(target.host) || isGitHub(target.host)
  const injected = builtin
    ? injectCredentials(
        target.host,
        keyed.headers,
        await builtinCredential(sources.credentials, target.host, keyed.path),
      )
    : withoutHopByHop(keyed.headers)
  if (injected === null) {
    return null
  }
  const origin = `https://${target.host}:${String(target.port)}`
  const url = keyed.path.startsWith('/') && URL.canParse(keyed.path, origin) ? new URL(keyed.path, origin) : null
  const own = !builtin && urlAllowed(`${origin}/`, await sources.allowed().catch(unlessLate([])))
  const { headers, applied, expired } = builtin
    ? { headers: injected, applied: [], expired: null }
    : await applyRules(sources.rules, url, injected, own)
  headers.host = target.port === 443 ? target.host : `${target.host}:${String(target.port)}`
  return { headers, applied, url, expired }
}
