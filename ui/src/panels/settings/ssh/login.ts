import { sshPassword, type SshAuth, type SshHost } from '@seti/shared'

/** Whether ssh can log in to the host at all: it has a key or a password. */
export const hostHasLogin = (host: SshHost) => host.auth === 'password' || host.key_id !== null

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
