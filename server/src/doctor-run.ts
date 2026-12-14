import fs from 'node:fs'
import path from 'node:path'
import type { CanaryState, LaunchCanary } from '@seti/shared'
import {
  CREDENTIALS,
  EA_SOCKET,
  EA_URL,
  HOST,
  NODE_SOCKET,
  NODE_SPLIT,
  PORT,
  PUBLIC_ACCESS,
  type PublicAccess,
} from './config.js'
import {
  claudeChecks,
  credentialsChecks,
  databaseChecks,
  githubChecks,
  portChecks,
  redisChecks,
  runtimeChecks,
  sandboxChecks,
  serviceChecks,
} from './doctor-checks.js'
import { doctorCodex } from './doctor-codex.js'
import { containerChecks } from './doctor-containers.js'
import { eaSocketChecks } from './doctor-ea.js'
import { hostNetworkChecks } from './doctor-host-network.js'
import { isLoopback, optionalKeys, type Check } from './doctor.js'
import { errorText } from './error-text.js'
import { checkOwnSocket } from './node/socket.js'

const EA_KEYS = ['openai-api-key', 'deepgram-api-key', 'elevenlabs-api-key']
const TURN_KEYS = ['cloudflare-turn-key-id', 'cloudflare-turn-api-token']

/** The public host's gate, and a warning when Cloudflare Access fronts it with no email list. */
export function publicAccessChecks(access: PublicAccess | null, s: string): Check[] {
  if (access === null) {
    return []
  }
  const gate = access.cloudflare === null ? 'passkey sign-in alone guards' : 'Cloudflare Access guards'
  const checks: Check[] = [{ section: s, state: 'ok', label: `${gate} ${access.origin}` }]
  if (access.cloudflare?.allowed === null) {
    const label = 'SETI_ACCESS_EMAILS is empty: until Require passkey is on, anyone Cloudflare Access lets in gets in'
    const fix = 'list the emails Seti admits in SETI_ACCESS_EMAILS, or turn on Settings, Sign-in: Require passkey'
    checks.push({ section: s, state: 'warn', label, fix, key: 'access' })
  }
  return checks
}

async function exposureChecks(): Promise<Check[]> {
  const s = 'Network'
  const checks: Check[] = []
  if (!isLoopback(HOST)) {
    const label = `listens on ${HOST}, so other machines reach the API (the local token still applies)`
    checks.push({ section: s, state: 'warn', label, fix: 'SETI_HOST=127.0.0.1 and a reverse proxy (docs/setup.md)' })
  }
  checks.push(...publicAccessChecks(PUBLIC_ACCESS, s))
  const token = path.join(CREDENTIALS.dir, 'local-token-user')
  const label = `open http://seti.localhost:${String(PORT)} and sign in with the token in ${token}`
  checks.push({ section: s, state: 'info', label })
  return [...checks, ...(await portChecks(HOST))]
}

function eaChecks(): Check[] {
  const s = 'Executive Assistant (optional)'
  const keys = optionalKeys(CREDENTIALS.dir, [...EA_KEYS, ...TURN_KEYS])
  if (!keys.set.includes('openai-api-key')) {
    const fix = `write the key to ${path.join(CREDENTIALS.dir, 'openai-api-key')}`
    return [{ section: s, state: 'info', label: 'no OpenAI key: the EA chat and voice stay off', fix }]
  }
  const voice = EA_KEYS.every((key) => keys.set.includes(key))
  const checks: Check[] = [
    { section: s, state: 'ok', label: 'OpenAI key set: the EA chat works' },
    voice
      ? { section: s, state: 'ok', label: 'Deepgram and ElevenLabs keys set: voice calls work' }
      : { section: s, state: 'info', label: 'voice calls need deepgram-api-key and elevenlabs-api-key' },
  ]
  if (TURN_KEYS.every((key) => keys.set.includes(key))) {
    checks.push({ section: s, state: 'ok', label: 'Cloudflare TURN keys set: calls work from other networks' })
  }
  return checks
}

/** With a separate node, whether it listens on a socket only this user can reach. */
function nodeChecks(): Check[] {
  if (!NODE_SPLIT) {
    return []
  }
  const section = 'Node (SETI_NODE=split)'
  if (!fs.existsSync(NODE_SOCKET)) {
    const fix = 'systemctl --user start seti-node.service, or scripts/start.sh node'
    return [{ section, state: 'fail', label: `no node listens on ${NODE_SOCKET}`, fix }]
  }
  try {
    checkOwnSocket(NODE_SOCKET, process.getuid?.() ?? -1)
  } catch (e) {
    const label = errorText(e)
    return [{ section, state: 'fail', label, fix: `chmod 700 ${path.dirname(NODE_SOCKET)}, then restart the node` }]
  }
  return [{ section, state: 'ok', label: `the node listens on ${NODE_SOCKET}, which only this user can reach` }]
}

const CANARY_STATES: Record<CanaryState, Check['state']> = {
  passed: 'ok',
  failed: 'fail',
  unavailable: 'info',
  skipped: 'info',
}

export const CANARY_SECTION = 'Launch canary'

/** The launch canary as a check: whether agents' sandboxes start their runtime. */
export function canaryCheck(canary: LaunchCanary): Check {
  const check: Check = {
    section: CANARY_SECTION,
    state: CANARY_STATES[canary.state],
    label: canary.line,
    key: 'canary',
  }
  return canary.state === 'failed' ? { ...check, fix: 'seti logs; for a moved agent, seti roots verify <id>' } : check
}

/** Every check of the install in `seti doctor`'s order; `canary` supplies the last section. */
export async function hostChecks(canary: () => Promise<Check[]>): Promise<Check[]> {
  const database = await databaseChecks()
  return [
    ...(await runtimeChecks()),
    ...credentialsChecks(),
    ...database.checks,
    ...(await redisChecks()),
    ...(await sandboxChecks()),
    ...(await containerChecks()),
    ...(await hostNetworkChecks()),
    ...(await claudeChecks(database.claudeToken)),
    ...(await githubChecks()),
    ...(await exposureChecks()),
    ...(await serviceChecks()),
    ...nodeChecks(),
    ...(await doctorCodex()),
    ...eaChecks(),
    ...(await eaSocketChecks(EA_URL, EA_SOCKET)),
    ...(await canary()),
  ]
}
