/**
 * The key that identifies a person across events: their address when the source gives one, else
 * their name compared without case, Unicode form or extra spaces. Null with neither.
 */
export function guestKey(email: string | null, name: string | null): string | null {
  if (email !== null && email.trim() !== '') {
    return `email:${email.trim().toLowerCase()}`
  }
  const plain = name?.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase() ?? ''
  return plain === '' ? null : `name:${plain}`
}
