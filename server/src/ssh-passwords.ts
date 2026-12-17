import { randomUUID } from 'node:crypto'
import type { SshHostValues, SshPasswordSecretName } from '@seti/shared'
import { HttpError } from './http.js'
import { sealedSecrets, secret } from './secrets.js'
import type { SshHostRow } from './store/ssh.js'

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

/** Plans a host's login from the saved form: a key, a new password, or the sealed one kept. */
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
  return { key_id: null, password_id: had ?? randomUUID(), seal: fields.password, drop: null, change }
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

/** The passwords of the hosts that log in with one, by alias; one that will not open is left out. */
export async function hostPasswords(hosts: readonly SshHostRow[]): Promise<{ alias: string; password: string }[]> {
  const opened = await Promise.all(
    hosts.map(async (host) => {
      if (host.password_id === null) {
        return null
      }
      const password = await secret(passwordSecret(host.password_id)).catch(() => null)
      return password === null ? null : { alias: host.alias, password }
    }),
  )
  return opened.filter((entry) => entry !== null)
}
