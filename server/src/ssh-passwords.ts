import { randomUUID } from 'node:crypto'
import type { NodeAnswer, SshHostValues, SshPasswordSecretName } from '@seti/shared'
import { HttpError } from './http.js'
import { sealedSecrets, secret } from './secrets.js'
import { chainDigest, knownName } from './ssh-config.js'
import { knownHostsText } from './ssh-files.js'
import { sshHostStore, type SshHostRow } from './store/ssh.js'

type MasterLogin = NodeAnswer<'ssh.passwords'>['passwords'][number]

const passwordSecret = (id: string): SshPasswordSecretName => `ssh_password:${id}`

/** What a password does in a host change, for its audit line; never the value. */
type PasswordChange = 'set' | 'replaced' | 'removed' | null

/** A host's login after a change: the ids it keeps, and the password to seal or to drop. */
export interface LoginPlan {
  key_id: string | null
  password_id: string | null
  /** A new or replaced password, sealed under password_id before the host row names it. */
  seal: string | null
  /** A password id whose sealed value goes once the host no longer names it. */
  drop: string | null
  change: PasswordChange
}

/**
 * Plans a host's login from the saved form: a key, the sealed password kept, or a new one under a
 * new id, so a master or a refusal of the old one never passes for the new one.
 */
export function planLogin(fields: SshHostValues, before: Pick<SshHostRow, 'password_id'> | null): LoginPlan {
  const had = before?.password_id ?? null
  if (fields.auth === 'key') {
    return { key_id: fields.key_id, password_id: null, seal: null, drop: had, change: had === null ? null : 'removed' }
  }
  if (fields.password === undefined) {
    if (had === null) {
      throw new HttpError(400, 'Type the password this host logs in with')
    }
    return { key_id: null, password_id: had, seal: null, drop: null, change: null }
  }
  const change = had === null ? 'set' : 'replaced'
  return { key_id: null, password_id: randomUUID(), seal: fields.password, drop: had, change }
}

/** Seals the plan's new password; run before the host row names it. */
export async function sealLogin(plan: LoginPlan): Promise<void> {
  if (plan.seal !== null && plan.password_id !== null) {
    await sealedSecrets.put(passwordSecret(plan.password_id), plan.seal)
  }
}

/** Removes a password no host names any more. */
export async function dropPassword(id: string | null): Promise<void> {
  if (id !== null) {
    await sealedSecrets.remove(passwordSecret(id))
  }
}

/** `password replaced` and the like, or null when the password did not change. */
export const passwordChange = (plan: LoginPlan): string | null =>
  plan.change === null ? null : `password ${plan.change}`

/** A host's password, or null when it has none or it will not open. */
export async function passwordOf(host: Pick<SshHostRow, 'password_id'>): Promise<string | null> {
  return host.password_id === null ? null : secret(passwordSecret(host.password_id)).catch(() => null)
}

/**
 * What the masters of these hosts may log in with now: each password host Seti has not stopped
 * logging in to, its password, and the digest of the chain and pins it must have been built for.
 */
export async function masterLogins(hosts: readonly SshHostRow[]): Promise<MasterLogin[]> {
  const [refused, known] = await Promise.all([sshHostStore.refusals(), knownHostsText(new Set(hosts.map(knownName)))])
  const logins = await Promise.all(
    hosts.map(async (host) => {
      const password = refused.has(host.alias) ? null : await passwordOf(host)
      if (password === null) {
        return null
      }
      const { alias, user, hostname } = host
      return { alias, user, hostname, password, digest: chainDigest(hosts, alias, known) }
    }),
  )
  return logins.filter((login) => login !== null)
}
