/** Why a read of Spotify failed, as the mod learns it: Seti's status, Spotify's own and a hint. */
export interface ReadFailure {
  status: number | null
  answered: number | null
  hint: string | null
}

export const SIGNED_OUT = 'Not connected, or the sign-in lapsed; connect Spotify again'
export const NOT_LISTED = 'Add your Spotify account under User Management in your Spotify app'
export const NEEDS_PREMIUM = "Spotify's Web API needs a Premium account"
const REFUSED_ACCOUNT = 'Spotify refused this account; check User Management in your Spotify app, and Premium'
const REFUSED_ADDRESS = 'Seti refused the address the mod asked for; please report this'
const TOO_OFTEN = 'Spotify asked Seti to read less often'
const SLOW = 'Spotify did not answer in time; Seti tries again shortly'
const UNWELL = 'Spotify is not answering properly; Seti tries again shortly'
const NOT_READ = 'Spotify could not be read'

/** Seti's own refusals, by status: not signed in, too often, an address it refused, too slow. */
const BY_STATUS: Readonly<Record<number, string>> = {
  409: SIGNED_OUT,
  429: TOO_OFTEN,
  403: REFUSED_ADDRESS,
  504: SLOW,
}

/** What Spotify answered, in Seti's fixed words with the next step; never Spotify's own text. */
function answeredReason(answered: number, hint: string | null): string {
  if (answered === 403) {
    if (hint === 'not-registered') {
      return NOT_LISTED
    }
    return hint === 'premium' ? NEEDS_PREMIUM : REFUSED_ACCOUNT
  }
  return answered >= 500 ? UNWELL : NOT_READ
}

/** A failed read as the Spotify row says it: the likely cause and what to do. */
export function reasonOf({ status, answered, hint }: ReadFailure): string {
  if (answered !== null) {
    return answeredReason(answered, hint)
  }
  return (status === null ? undefined : BY_STATUS[status]) ?? NOT_READ
}
