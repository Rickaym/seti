import { redactCredentials, SECRET_WORD } from './scrub.js'

const CREDENTIAL_NAME = new RegExp(String.raw`${SECRET_WORD}|auth|sig|session|pass|pwd|jwt|bearer|cookie|access`, 'i')

const MIN_RANDOM_LENGTH = 20
const MIN_RANDOM_BITS = 3.5
const PRINTABLE_NAME = /^[\w.-]{1,40}$/

/** Shannon entropy in bits per character. */
function bitsPerChar(value: string): number {
  const counts = new Map<string, number>()
  for (const char of value) {
    counts.set(char, (counts.get(char) ?? 0) + 1)
  }
  let bits = 0
  for (const count of counts.values()) {
    const share = count / value.length
    bits -= share * Math.log2(share)
  }
  return bits
}

/** A value shaped like a known credential, or long, mixed and random enough to be a key. */
function looksLikeKey(value: string): boolean {
  if (redactCredentials(value) !== value) {
    return true
  }
  return (
    value.length >= MIN_RANDOM_LENGTH &&
    /[a-z]/i.test(value) &&
    /\d/.test(value) &&
    bitsPerChar(value) >= MIN_RANDOM_BITS
  )
}

/** Why one query parameter can carry a secret; it is named only when its name is plain. */
function paramProblem(name: string, value: string): string | null {
  if (looksLikeKey(name)) {
    return 'a query parameter name in its URL looks like a key'
  }
  const label = PRINTABLE_NAME.test(name) ? `the query parameter ${name}` : 'a query parameter'
  if (CREDENTIAL_NAME.test(name)) {
    return `${label} in its URL can carry a key`
  }
  return looksLikeKey(value) ? `the value of ${label} in its URL looks like a key` : null
}

/**
 * Why a server URL can carry a secret: a user name or password, or a query parameter whose name
 * or value looks like a credential. Null when it carries none. The answer never holds a value.
 */
export function urlSecret(url: string): string | null {
  if (!URL.canParse(url)) {
    return url.includes('?') || url.includes('@') ? 'Seti cannot read its URL' : null
  }
  const parsed = new URL(url)
  if (parsed.username !== '' || parsed.password !== '') {
    return 'its URL holds a user name or password'
  }
  for (const [name, value] of parsed.searchParams) {
    const problem = paramProblem(name, value)
    if (problem !== null) {
      return problem
    }
  }
  return null
}
