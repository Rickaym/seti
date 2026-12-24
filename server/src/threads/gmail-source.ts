import { inQuotes } from '@seti/shared'
import type { ThreadSource } from './sources.js'
import { gmailTitles } from './titles.js'

/** A Gmail thread as an update names it: by its subject when Seti knows it (THR-17). */
export async function gmailPlace(thread: string): Promise<string> {
  const title = (await gmailTitles.of([thread])).get(thread)
  return title === undefined ? 'a Gmail thread' : `the Gmail thread ${inQuotes(title)}`
}

/** Gmail threads Seti reads itself (THR-11); no webhook delivers them. */
export const GMAIL: ThreadSource = {
  service: 'gmail',
  label: 'Gmail',
  ordered: true,
  mentionsOnlyUnfiltered: false,
  isMessage: () => false,
  read: () => null,
  profileName: () => null,
  place: gmailPlace,
  author: async (address, name) => Promise.resolve(name === null ? address : `${name} (${address})`),
  readable: async (body) => Promise.resolve(body),
  mentionsOwner: () => false,
  link: () => null,
}
