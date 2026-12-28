import type { IncomingHttpHeaders, OutgoingHttpHeaders } from 'node:http'
import { urlAllowed } from '@seti/shared'
import { unlessLate, type Target } from './egress-answers.js'
import { ANTHROPIC_HOSTS, anthropicSigner, type SentRequest } from './egress-anthropic.js'
import {
  builtinCredential,
  type EgressCredentials,
  injectCredentials,
  isGitHub,
  withoutHopByHop,
  withoutLogin,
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

/** Where a request goes and its method, which decides whether Anthropic's hosts get a login. */
interface Sent extends Target {
  method?: string | undefined
}

interface Sources {
  credentials: EgressCredentials
  allowed: () => Promise<readonly string[]>
  rules: readonly EgressRule[]
}

/** The request's headers with Seti's own token on its hosts; null without the one it needs. */
async function signedHeaders(
  request: SentRequest,
  headers: IncomingHttpHeaders,
  credentials: EgressCredentials,
): Promise<OutgoingHttpHeaders | null> {
  if (anthropicSigner(request) === 'none') {
    return withoutLogin(headers)
  }
  return injectCredentials(request.host, headers, await builtinCredential(credentials, request))
}

/** Seti's own token on its hosts, else the task's connection headers; null without Claude's. */
export async function outgoingRequest(target: Sent, keyed: Keyed, sources: Sources): Promise<Outgoing | null> {
  const builtin = ANTHROPIC_HOSTS.includes(target.host) || isGitHub(target.host)
  const request = { host: target.host, method: target.method, path: keyed.path }
  const injected = builtin
    ? await signedHeaders(request, keyed.headers, sources.credentials)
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
