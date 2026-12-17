import { LOGIN_REASONS, MACHINE_REFUSAL } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { launchVerdict, probeVerdict, sentLine } from './ssh-master-signals.js'

const target = { user: 'files', hostname: 'sftp.example' }
const NONCE = '6f1c2a9e0b7d4c3a8e5f1b2d3c4a5e6f'
const AUTHENTICATED = 'Authenticated to sftp.example ([192.0.2.7]:22) using "password".'

describe('a probe', () => {
  it("takes the methods only from the target's own refusal, even after a jump hop's", () => {
    const said = ['ops@bastion: Permission denied (publickey).', 'files@sftp.example: Permission denied (password).']
    expect(probeVerdict(said.join('\n'), target)).toEqual({ method: 'password' })
    const interactive = 'FILES@SFTP.example: Permission denied (publickey,keyboard-interactive).'
    expect(probeVerdict(interactive, target)).toEqual({ method: 'keyboard-interactive' })
  })

  it("counts a jump hop's refusal, or anything else, as a miss that may be retried", () => {
    for (const said of ['ops@bastion: Permission denied (publickey).', 'Connection closed by UNKNOWN port 65535', '']) {
      expect(probeVerdict(said, target)).toEqual({ reason: LOGIN_REASONS.unreached, final: false })
    }
  })

  it('stops for a host key that is not pinned, or a host that takes no password', () => {
    expect(probeVerdict('Host key verification failed.', target)).toEqual({
      reason: LOGIN_REASONS.hostKey,
      final: true,
    })
    const keysOnly = 'files@sftp.example: Permission denied (publickey).'
    expect(probeVerdict(keysOnly, target)).toEqual({ reason: LOGIN_REASONS.noMethod, final: true })
  })
})

describe('a launch that got no socket', () => {
  it('is a refusal once askpass said so with its nonce, and no server text is kept', () => {
    const said = [sentLine(NONCE), 'files@sftp.example: Permission denied (password). secret-echo'].join('\n')
    expect(launchVerdict(said, NONCE)).toEqual({ reason: LOGIN_REASONS.refused, final: true, loggedIn: false })
  })

  it('logged in only on the whole line ssh writes, after the password was sent', () => {
    expect(launchVerdict([sentLine(NONCE), AUTHENTICATED].join('\n'), NONCE)).toMatchObject({
      loggedIn: true,
      final: false,
    })
  })

  it('cannot be faked by a banner holding both signals', () => {
    const banner = [AUTHENTICATED, sentLine('0'.repeat(32)), `x ${AUTHENTICATED}`]
    expect(launchVerdict([...banner, sentLine(NONCE)].join('\n'), NONCE)).toEqual({
      reason: LOGIN_REASONS.refused,
      final: true,
      loggedIn: false,
    })
    expect(launchVerdict(banner.join('\n'), NONCE)).toEqual({
      reason: LOGIN_REASONS.unreached,
      final: false,
      loggedIn: false,
    })
  })
})

describe('a host on this machine', () => {
  const refused = `2026/12/17 21:21:07 socat[3439] E CONNECT 127.0.0.1:2222: ${MACHINE_REFUSAL}`

  it("stops for good with Seti's own reason, on a probe and on a launch", () => {
    expect(probeVerdict(refused, target)).toEqual({ reason: LOGIN_REASONS.machine, final: true })
    expect(launchVerdict(refused, NONCE)).toEqual({ reason: LOGIN_REASONS.machine, final: true, loggedIn: false })
    expect(LOGIN_REASONS.machine).toContain(MACHINE_REFUSAL)
  })
})
