import type { ThreadSource } from './sources.js'

/** Gmail threads Seti reads itself (THR-11); no webhook delivers them. */
export const GMAIL: ThreadSource = {
  service: 'gmail',
  label: 'Gmail',
  ordered: true,
  mentionsOnlyUnfiltered: false,
  isMessage: () => false,
  read: () => null,
  profileName: () => null,
  place: async () => Promise.resolve('a Gmail thread'),
  author: async (address, name) => Promise.resolve(name === null ? address : `${name} (${address})`),
  readable: async (body) => Promise.resolve(body),
  mentionsOwner: () => false,
  link: () => null,
}
