import path from 'node:path'
import { LOOPBACK_USER } from './egress-loopback.js'
import type { LaunchPlan } from './launch-plan.js'
import { proxyHere } from './proxy-owner.js'
import { gitEnv } from './sandbox-git.js'
import { readLoopback, type LoopbackAt } from './task-loopback.js'
import { sandboxCaPublic, startProxy } from './task-proxy.js'
import { GITHUB_PLACEHOLDER } from './task-sandbox.js'

const LOCAL = 'localhost,127.0.0.1,::1'

/**
 * The variables that send a process's HTTP through the agent's proxy on loopback and make it
 * trust the proxy's CAs, whose public certificates only these files hold. With a GitHub token in
 * the credential, gh and git use the proxy's token too, over https.
 */
function hostProxyVariables(at: LoopbackAt, caDir: string, github: boolean): Record<string, string> {
  const url = `http://${LOOPBACK_USER}:${at.token}@127.0.0.1:${String(at.port)}`
  const bundle = path.join(caDir, 'bundle.pem')
  return {
    HTTPS_PROXY: url,
    HTTP_PROXY: url,
    https_proxy: url,
    http_proxy: url,
    NO_PROXY: LOCAL,
    no_proxy: LOCAL,
    NODE_USE_ENV_PROXY: '1',
    NODE_EXTRA_CA_CERTS: path.join(caDir, 'ca.pem'),
    SSL_CERT_FILE: bundle,
    GIT_SSL_CAINFO: bundle,
    CURL_CA_BUNDLE: bundle,
    REQUESTS_CA_BUNDLE: bundle,
    ...(github ? { GH_TOKEN: GITHUB_PLACEHOLDER, GH_PROMPT_DISABLED: '1', ...gitEnv() } : {}),
  }
}

/**
 * Opens the agent's proxy for a process it starts outside the sandbox with Seti's proxy on, and
 * the variables that point the process at it; none while the proxy is off for it.
 */
export async function hostProxyEnv(taskId: string, plan: LaunchPlan): Promise<Record<string, string>> {
  if (plan.sandbox !== null || plan.hostProxy === null) {
    return {}
  }
  await proxyHere(taskId, plan.grant, async () => startProxy(taskId, plan.grant))
  const at = readLoopback(taskId)
  if (at === null) {
    throw new Error("Seti's proxy for this agent did not open on loopback; try again, or turn it off")
  }
  return hostProxyVariables(at, (await sandboxCaPublic()).publicDir, plan.hostProxy.github)
}
