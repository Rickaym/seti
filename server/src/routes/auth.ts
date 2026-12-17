import {
  enforcementInput,
  passkeyNameInput,
  passkeyRegisterInput,
  setupCodeInput,
  signInInput,
  type AuditDetail,
  type AuthSettings,
  type AuthState,
  type PasskeyInfo,
  type SignInMethod,
} from '@seti/shared'
import { Hono, type Context } from 'hono'
import { currentPublicHost, currentRequestSource } from '../access.js'
import { audit } from '../audit.js'
import { currentBrowserSession } from '../browser-session.js'
import type { PublicAccess } from '../config.js'
import { userOnly } from '../ea-guard.js'
import { fail, HttpError, ok, validJson } from '../http.js'
import { requireStepUpWhileEnforced } from '../mods/consent-guard.js'
import {
  ceremonySetupHash,
  registerPasskey,
  registrationOptions,
  signInOptions,
  SignInFailure,
  verifySignIn,
} from '../passkeys.js'
import { clientAddress, clientKey, mayAuditRefusal, rateLimiter } from '../rate-limit.js'
import { hostnameOf, relyingParty } from '../relying-party.js'
import {
  authEnforced,
  consumeSetupCode,
  endSession,
  sessionsGone,
  setupCodeHash,
  setupCodeValid,
  startSession,
  storeEnforced,
} from '../seti-auth.js'
import { setupCodeCommand } from '../setup-code-command.js'
import { announce, firstSignIn, noticesFor, pushReach, quoted, requestDevice } from '../sign-in-notices.js'
import { requireSteppedUpSession } from '../step-up-guard.js'
import { passkeyRows, sessionRows, type PasskeyRow } from '../store/auth.js'
import { authSessionRoutes } from './auth-sessions.js'

/** Why turning Require passkey off was refused to anything but a session that just confirmed. */
export const RELAX_REFUSAL =
  'Only a browser that just confirmed with a passkey turns Require passkey off; lost every passkey? ' +
  'Run seti setup-code on the host to enroll a new one'

const WINDOW_MS = 10 * 60_000
/** Sign-in and setup attempts per client per ten minutes; no shared cap anyone could drain. */
const perClient = rateLimiter(20, WINDOW_MS)

function limited(c: Context): Response | null {
  const key = clientKey(c, currentPublicHost() !== null)
  if (perClient.take(key)) {
    return null
  }
  return fail(c, 429, 'Too many attempts', 'Too many sign-in attempts; wait a few minutes and try again')
}

const secure = () => currentPublicHost() !== null

const clientIp = (c: Context) => (secure() ? clientAddress(c) : null)

/** Records a refused attempt, at most a few per client, so a flood cannot fill the audit log. */
async function auditRefusal(c: Context, summary: string, detail: AuditDetail): Promise<void> {
  if (!mayAuditRefusal(clientKey(c, secure()))) {
    return
  }
  await audit.record({ actor: 'user', kind: 'system.signin_failed', subject_type: 'system', summary, detail })
}

function methodOf(): SignInMethod | null {
  switch (currentRequestSource()?.via) {
    case 'session':
      return 'passkey'
    case 'local':
      return 'local'
    case 'public':
      return 'access'
    case 'ea':
    case 'agent':
    case 'device':
    case 'mod':
    case undefined:
      return null
  }
}

async function stateOf(c: Context, signedIn: SignInMethod | null = methodOf()): Promise<AuthState> {
  const rpId = currentPublicHost()?.hostname ?? hostnameOf(c)
  return {
    signed_in: signedIn !== null,
    method: signedIn,
    passkeys: (await passkeyRows.countFor(rpId)) > 0,
    local: currentPublicHost() === null,
    setup_command: setupCodeCommand(),
  }
}

const passkeyInfo = (row: PasskeyRow): PasskeyInfo => ({
  id: row.id,
  name: row.name,
  rp_id: row.rp_id,
  synced: row.synced,
  created_at: row.created_at,
  last_used_at: row.last_used_at,
})

/**
 * Signs this browser in with the passkey it just used or enrolled. A first sign-in with the
 * passkey on this kind of device is announced, unless the passkey is new and announced itself.
 */
async function signInWith(c: Context, row: PasskeyRow, { announce: tell }: { announce: boolean }): Promise<string> {
  const host = currentPublicHost()?.hostname ?? hostnameOf(c)
  const device = requestDevice(c)
  const sessionId = await startSession(c, { passkeyId: row.id, host, secure: secure(), ip: clientIp(c) })
  const first = await firstSignIn({ method: 'passkey', passkeyId: row.id, device })
  await audit.record({
    actor: 'user',
    kind: 'system.signin',
    subject_type: 'system',
    subject_id: row.id,
    summary: `Signed in with the passkey "${row.name}" on ${host}, from ${device}`,
    detail: { passkey: row.name, host, ip: clientIp(c), device, first },
  })
  if (first && tell) {
    await announce({
      kind: 'signin',
      title: 'New sign-in',
      body: `${device} signed in with the passkey ${quoted(row.name)} on ${host}`,
      sessionId,
    })
  }
  return sessionId
}

/** Audits and announces a new passkey; the browser that added it, `sessionId`, does not show it. */
async function recordAdded(c: Context, row: PasskeyRow, how: string, sessionId: string | null): Promise<void> {
  const device = requestDevice(c)
  await audit.record({
    actor: 'user',
    kind: 'system.passkey_added',
    subject_type: 'system',
    subject_id: row.id,
    summary: `Added the passkey "${row.name}" for ${row.rp_id}${how}, from ${device}`,
    detail: { name: row.name, rp_id: row.rp_id, synced: row.synced, device },
  })
  await announce({
    kind: 'passkey',
    title: 'New passkey',
    body: `The passkey ${quoted(row.name)} for ${row.rp_id} was added${how} from ${device}`,
    sessionId,
  })
}

/**
 * Enrolling from a passkey session takes a fresh check while Require passkey is on, so a stolen
 * session cannot add its own passkey; the local token on this machine may always enroll (API-33).
 */
async function stepUpToEnroll(): Promise<void> {
  if (currentRequestSource()?.via !== 'local') {
    await requireStepUpWhileEnforced()
  }
}

/** Why enforcement cannot be turned on: no public host, or no passkey that signs in to it. */
async function enforceBlocked(access: PublicAccess | null): Promise<string | null> {
  if (access === null) {
    return 'Seti has no public hostname; loopback always takes the local token'
  }
  if ((await passkeyRows.countFor(access.hostname)) === 0) {
    return `Add a passkey on ${access.hostname} first, so you can still sign in there`
  }
  return null
}

async function settingsOf(access: PublicAccess | null): Promise<AuthSettings> {
  return {
    enforced: await authEnforced(),
    cloudflare_access: (access?.cloudflare ?? null) !== null,
    public_host: access?.hostname ?? null,
    enforce_blocked: await enforceBlocked(access),
  }
}

/** The public host while only a passkey opens it, which must keep at least one; else null. */
async function gatedHost(access: PublicAccess | null): Promise<string | null> {
  if (access === null) {
    return null
  }
  return access.cloudflare === null || (await authEnforced()) ? access.hostname : null
}

async function passkeyOf(c: Context): Promise<PasskeyRow> {
  const row = await passkeyRows.get(c.req.param('id') ?? '')
  if (row === undefined) {
    throw new HttpError(404, 'No such passkey')
  }
  return row
}

/** Seti's own sign-in: passkeys, browser sessions, host setup codes and the enforcement switch. */
export function authRoutes(access: PublicAccess | null): Hono {
  const app = new Hono()
  app
    .use('*', userOnly('change sign-in, passkeys or sessions'))
    .get('/', async (c) => ok(c, await stateOf(c)))
    .post('/signin/options', async (c) => limited(c) ?? ok(c, await signInOptions(relyingParty(c))))
    .post('/signin', validJson(signInInput), async (c) => {
      const refusal = limited(c)
      if (refusal !== null) {
        return refusal
      }
      const rp = relyingParty(c)
      let row: PasskeyRow
      try {
        row = await verifySignIn(c.req.valid('json'), rp)
      } catch (e) {
        if (!(e instanceof SignInFailure)) {
          throw e
        }
        await auditRefusal(c, `Refused a passkey sign-in on ${rp.id}: ${e.message}`, {
          host: rp.id,
          ip: clientIp(c),
          reason: e.message,
        })
        return fail(c, 401, 'Sign-in failed', 'That passkey did not sign in to this Seti')
      }
      await signInWith(c, row, { announce: true })
      return ok(c, await stateOf(c, 'passkey'))
    })
    .post('/setup/options', validJson(setupCodeInput), async (c) => {
      const refusal = limited(c)
      if (refusal !== null) {
        return refusal
      }
      const { code } = c.req.valid('json')
      if (!(await setupCodeValid(code))) {
        await auditRefusal(c, 'Refused a setup code that was wrong, used or expired', {
          ip: clientIp(c),
          reason: 'bad setup code',
        })
        return fail(c, 401, 'Wrong code', 'That setup code is wrong, used or expired; make a new one on the host')
      }
      return ok(c, await registrationOptions(relyingParty(c), 'setup', setupCodeHash(code)))
    })
    .post('/setup', validJson(passkeyRegisterInput), async (c) => {
      const refusal = limited(c)
      if (refusal !== null) {
        return refusal
      }
      const input = c.req.valid('json')
      const hash = ceremonySetupHash(input.ceremony)
      if (hash === null || !(await consumeSetupCode(hash))) {
        await auditRefusal(c, 'Refused a passkey setup whose code expired or was used', {
          ip: clientIp(c),
          reason: 'setup code gone',
        })
        return fail(c, 401, 'Wrong code', 'That setup code expired or was used; make a new one on the host')
      }
      const row = await registerPasskey(input, relyingParty(c), 'setup')
      await recordAdded(c, row, ' with a setup code', await signInWith(c, row, { announce: false }))
      return ok(c, await stateOf(c, 'passkey'))
    })
    .post('/signout', async (c) => {
      const sessionId = currentBrowserSession()
      await endSession(c, secure())
      if (sessionId !== null) {
        await audit.record({
          actor: 'user',
          kind: 'system.signout',
          subject_type: 'system',
          subject_id: sessionId,
          summary: 'Signed out this browser',
        })
      }
      return ok(c, await stateOf(c, null))
    })
    .get('/settings', async (c) => ok(c, await settingsOf(access)))
    .get('/notices', async (c) => ok(c, await noticesFor()))
    .put('/enforcement', validJson(enforcementInput), async (c) => {
      const { enforced } = c.req.valid('json')
      const blocked = enforced ? await enforceBlocked(access) : null
      if (blocked !== null) {
        return fail(c, 409, 'Not yet', blocked)
      }
      if (!enforced && (await authEnforced())) {
        await requireSteppedUpSession(RELAX_REFUSAL)
      }
      await storeEnforced(enforced)
      await audit.record({
        actor: 'user',
        kind: 'system.auth_enforcement_changed',
        subject_type: 'system',
        summary: enforced ? 'Required passkey sign-in on the public host' : 'Let Cloudflare Access sign browsers in',
        detail: { enforced },
      })
      return ok(c, await settingsOf(access))
    })
    .get('/passkeys', async (c) => ok(c, (await passkeyRows.list()).map(passkeyInfo)))
    .post('/passkeys/options', async (c) => {
      await stepUpToEnroll()
      return ok(c, await registrationOptions(relyingParty(c), 'register'))
    })
    .post('/passkeys', validJson(passkeyRegisterInput), async (c) => {
      await stepUpToEnroll()
      const row = await registerPasskey(c.req.valid('json'), relyingParty(c), 'register')
      const signedIn = currentBrowserSession() ?? (await signInWith(c, row, { announce: false }))
      await recordAdded(c, row, '', signedIn)
      return ok(c, passkeyInfo(row))
    })
    .patch('/passkeys/:id', validJson(passkeyNameInput), async (c) => {
      await requireStepUpWhileEnforced()
      const row = await passkeyOf(c)
      const { name } = c.req.valid('json')
      await passkeyRows.rename(row.id, name)
      await audit.record({
        actor: 'user',
        kind: 'system.passkey_renamed',
        subject_type: 'system',
        subject_id: row.id,
        summary: `Renamed the passkey "${row.name}" to "${name}"`,
        detail: { name, previous_name: row.name },
      })
      return ok(c, passkeyInfo({ ...row, name }))
    })
    .delete('/passkeys/:id', async (c) => {
      await requireStepUpWhileEnforced()
      const row = await passkeyOf(c)
      const signedIn = await sessionRows.idsForPasskey(row.id)
      const reach = await pushReach()
      const outcome = await passkeyRows.deleteUnlessLast(row.id, await gatedHost(access))
      if (outcome === 'last') {
        return fail(
          c,
          409,
          'Last passkey',
          `This is the last passkey for ${row.rp_id}, which needs one to sign in; add another first`,
        )
      }
      if (outcome === 'missing') {
        throw new HttpError(404, 'No such passkey')
      }
      await audit.record({
        actor: 'user',
        kind: 'system.passkey_removed',
        subject_type: 'system',
        subject_id: row.id,
        summary: `Removed the passkey "${row.name}" and signed out its sessions`,
        detail: { name: row.name, rp_id: row.rp_id },
      })
      await sessionsGone(signedIn)
      await announce({
        kind: 'passkey_removed',
        title: 'Passkey removed',
        body: `The passkey ${quoted(row.name)} for ${row.rp_id} was removed from ${requestDevice(c)}`,
        sessionId: currentBrowserSession(),
        reach,
      })
      return ok(c, { removed: true })
    })
    .route('/sessions', authSessionRoutes)
  return app
}
