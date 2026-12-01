import type { PublicAddresses, PublicSurface } from '@seti/shared'
import { audit } from './audit.js'
import { publicHostname } from './config.js'
import { now } from './db.js'
import { refuseAgent } from './ea-guard.js'
import { HttpError } from './http.js'
import { publicAddresses, rememberPublicAddresses } from './public-surface.js'
import { publicAddressRows } from './store/public-addresses.js'

const SERVES: Readonly<Record<PublicSurface, string>> = { share: 'share links', hooks: 'webhooks' }

function originOf(url: string, mainHostname: string | null): string {
  let hostname: string
  try {
    hostname = publicHostname(url, 'The address')
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : 'The address is not a URL')
  }
  if (hostname === mainHostname) {
    throw new HttpError(400, `${hostname} is Seti's own public hostname; use another one`)
  }
  return `https://${hostname}`
}

/**
 * Sets or clears the hostname one surface is served on. Only the user changes it: it decides
 * what Seti answers on the internet.
 */
export async function setPublicAddress(
  surface: PublicSurface,
  url: string | null,
  mainHostname: string | null,
): Promise<PublicAddresses> {
  refuseAgent(`change the public address for ${SERVES[surface]}`)
  const origin = url === null || url === '' ? null : originOf(url, mainHostname)
  await publicAddressRows.set(surface, origin, now())
  const addresses = { ...(await publicAddresses()), [surface]: origin }
  rememberPublicAddresses(addresses)
  await audit.record({
    actor: 'user',
    kind: 'system.public_address_changed',
    subject_type: 'system',
    summary:
      origin === null
        ? `Serves ${SERVES[surface]} on Seti's own host only`
        : `Serves ${SERVES[surface]} on ${origin} as well`,
    detail: { surface, origin },
  })
  return addresses
}
