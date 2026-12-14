/** Who signed in, as sign-in notices tell first sign-ins apart; the device is its coarse label. */
export type SignInWho =
  | { method: 'passkey'; passkeyId: string; device: string }
  | { method: 'local'; device: string }
  | { method: 'access'; identity: string | null }

/** The key a first sign-in is remembered by: a passkey or the local token on one kind of device. */
export function signInKey(who: SignInWho): string {
  switch (who.method) {
    case 'passkey':
      return `passkey:${who.passkeyId}:${who.device}`
    case 'local':
      return `local:${who.device}`
    case 'access':
      return `access:${(who.identity ?? '').toLowerCase()}`
  }
}
