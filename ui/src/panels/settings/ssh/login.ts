import { sshPassword, type SshAuth, type SshHost } from '@seti/shared'

/** Whether ssh can log in to the host at all: it has a key or a password. */
export const hostHasLogin = (host: SshHost) => host.auth === 'password' || host.key_id !== null

/** Whether the form changes the host's login, and whether it has enough to save. */
export function loginState(
  host: SshHost,
  auth: SshAuth,
  password: string,
  key: { id: string; chosen: boolean },
): { changed: boolean; ready: boolean } {
  if (auth === 'key') {
    return { changed: auth !== host.auth || key.id !== (host.key_id ?? ''), ready: key.chosen }
  }
  return { changed: auth !== host.auth || password !== '', ready: host.auth === 'password' || password !== '' }
}

/** A host form's login, its key added once chosen; a password only when typed. Else what to fix. */
export function loginBody(
  auth: SshAuth,
  password: string,
  saved: boolean,
): { ok: true; body: Record<string, unknown> } | { ok: false; problem: string } {
  if (auth === 'key') {
    return { ok: true, body: { auth } }
  }
  if (password === '') {
    return saved ? { ok: true, body: { auth, key_id: null } } : { ok: false, problem: 'Type the password' }
  }
  const parsed = sshPassword.safeParse(password)
  return parsed.success
    ? { ok: true, body: { auth, key_id: null, password: parsed.data } }
    : { ok: false, problem: parsed.error.issues[0]?.message ?? 'Check the password' }
}
