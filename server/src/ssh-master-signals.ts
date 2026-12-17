import { LOGIN_REASONS, MACHINE_REFUSAL, type LoginReason } from '@seti/shared'

export type Method = 'password' | 'keyboard-interactive'

/** The hop whose own answers count: the user and host name ssh names it by. */
export interface Target {
  user: string
  hostname: string
}

/** What askpass writes to ssh's stderr after handing over the password, with a nonce per launch. */
export const sentLine = (nonce: string) => `seti-askpass sent ${nonce}`

/** The line ssh at LogLevel VERBOSE writes once the host took the login, whole. */
const AUTHENTICATED = /^Authenticated to \S+ \(\[[^\]]+\]:\d+\) using "(?:password|keyboard-interactive)"\.$/
/** What ssh writes when a host key does not match the pinned ones; masters' jump hops are quiet. */
const HOST_KEY = /^Host key verification failed\.$/

const linesOf = (stderr: string) => stderr.split('\n').map((line) => line.trim())

/** The proxy's reason phrase for a host on this machine, as socat writes it on the master's way. */
const onThisMachine = (lines: readonly string[]) => lines.some((line) => line.endsWith(`: ${MACHINE_REFUSAL}`))

const MACHINE = { reason: LOGIN_REASONS.machine, final: true } as const

/** Why a probe cannot go on, `final` when no retry fixes it; or the one method to use. */
export type ProbeVerdict = { method: Method } | { reason: LoginReason; final: boolean }

/**
 * Reads a probe's stderr. Only the target's own "user@host: Permission denied (...)" line names
 * the methods it offers; any other failure, a jump hop's included, is a miss that may be retried.
 */
export function probeVerdict(stderr: string, target: Target): ProbeVerdict {
  const lines = linesOf(stderr)
  if (onThisMachine(lines)) {
    return MACHINE
  }
  if (lines.some((line) => HOST_KEY.test(line))) {
    return { reason: LOGIN_REASONS.hostKey, final: true }
  }
  const prefix = `${target.user}@${target.hostname}: Permission denied (`.toLowerCase()
  const own = lines.find((line) => line.toLowerCase().startsWith(prefix) && line.endsWith(').'))
  if (own === undefined) {
    return { reason: LOGIN_REASONS.unreached, final: false }
  }
  const offered = own.slice(prefix.length, -2).split(',')
  if (offered.includes('password')) {
    return { method: 'password' }
  }
  if (offered.includes('keyboard-interactive')) {
    return { method: 'keyboard-interactive' }
  }
  return { reason: LOGIN_REASONS.noMethod, final: true }
}

/** How a launch that got no socket ended: logged in and stopped, refused for good, or a miss. */
export interface LaunchVerdict {
  reason: LoginReason
  final: boolean
  loggedIn: boolean
}

/**
 * Reads a failed launch's stderr. The password counts as sent only on askpass's line with
 * this launch's nonce, and a login as taken only on ssh's own whole line after it, so a
 * banner can fake neither.
 */
export function launchVerdict(stderr: string, nonce: string): LaunchVerdict {
  const lines = linesOf(stderr)
  const sentAt = lines.indexOf(sentLine(nonce))
  const loggedIn = sentAt >= 0 && lines.some((line, at) => at > sentAt && AUTHENTICATED.test(line))
  if (loggedIn) {
    return { reason: LOGIN_REASONS.stopped, final: false, loggedIn }
  }
  if (onThisMachine(lines)) {
    return { ...MACHINE, loggedIn }
  }
  if (lines.some((line) => HOST_KEY.test(line))) {
    return { reason: LOGIN_REASONS.hostKey, final: true, loggedIn }
  }
  return sentAt >= 0
    ? { reason: LOGIN_REASONS.refused, final: true, loggedIn }
    : { reason: LOGIN_REASONS.unreached, final: false, loggedIn }
}
