import { publicAddressInput, publicAddressParam } from '@seti/shared'
import { Hono, type MiddlewareHandler } from 'hono'
import { currentRequestSource } from '../access.js'
import type { PublicAccess } from '../config.js'
import { refuseEa } from '../ea-guard.js'
import { fail, ok, valid, validJson } from '../http.js'
import { setPublicAddress } from '../public-addresses.js'
import { publicAddresses } from '../public-surface.js'

const WHAT = 'change where Seti answers on the internet'

const userOnly: MiddlewareHandler = async (c, next) => {
  const via = currentRequestSource()?.via
  if (via === 'ea') {
    return refuseEa(c, WHAT)
  }
  if (via !== 'local' && via !== 'session' && via !== 'public') {
    return fail(c, 403, 'Forbidden', 'Only the user sets public addresses')
  }
  await next()
  return undefined
}

/** The hostnames share links and webhooks are served on; a security setting only the user changes. */
export const publicAddressRoutes = (access: PublicAccess | null) =>
  new Hono()
    .use('*', userOnly)
    .get('/', async (c) => ok(c, await publicAddresses()))
    .put('/:surface', valid('param', publicAddressParam), validJson(publicAddressInput), async (c) =>
      ok(c, await setPublicAddress(c.req.valid('param').surface, c.req.valid('json').url, access?.hostname ?? null)),
    )
