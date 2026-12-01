import { HOOKS_PREFIX, PUBLIC_SURFACES, type PublicAddresses, type PublicSurface } from '@seti/shared'
import type { Context, Next } from 'hono'
import { isPublicShareRequest } from './share-path.js'

/** A public hostname and the https origin a browser reaches it at. */
export interface PublicHost {
  hostname: string
  origin: string
}

/** A hostname that serves only some public surfaces, and which. */
export interface SurfaceHost extends PublicHost {
  surfaces: readonly PublicSurface[]
}

/** Finds the surface host a hostname is, if any; the server reads the addresses from Settings. */
export type SurfaceLookup = (hostname: string) => Promise<SurfaceHost | null>

const hostnameOf = (origin: string) => new URL(origin).hostname

/** The surfaces a Host serves when it is a public address; null for every other host. */
export function surfaceOf(hostname: string, addresses: PublicAddresses): SurfaceHost | null {
  const surfaces = PUBLIC_SURFACES.filter((surface) => {
    const origin = addresses[surface]
    return origin !== null && hostnameOf(origin) === hostname
  })
  return surfaces.length === 0 ? null : { hostname, origin: `https://${hostname}`, surfaces }
}

/** A webhook delivery to exactly one channel's id. */
const HOOK_PATH = new RegExp(`^${HOOKS_PREFIX}[\\w-]{24}$`)

/** What a surface host serves: a share's public parts, or a webhook delivery; nothing else. */
export function surfaceAllows(surfaces: readonly PublicSurface[], method: string, path: string): boolean {
  if (surfaces.includes('share') && isPublicShareRequest(method, path)) {
    return true
  }
  return surfaces.includes('hooks') && method === 'POST' && HOOK_PATH.test(path)
}

/**
 * A request on a surface host: the bare 404 for anything it does not serve, so the host shows no
 * app, sign-in or API, and never a cookie.
 */
export async function serveSurface(c: Context, next: Next, host: SurfaceHost): Promise<Response | undefined> {
  if (!surfaceAllows(host.surfaces, c.req.method, c.req.path)) {
    return c.text('Not found\n', 404)
  }
  await next()
  c.res.headers.delete('Set-Cookie')
  return undefined
}

/** Seti's own public host and each surface host, for the headers that name a public origin. */
export function publicHostsOf(main: PublicHost | null, addresses: PublicAddresses): PublicHost[] {
  const origins = Object.values(addresses).filter((origin) => origin !== null)
  const surfaces = origins.map((origin) => ({ hostname: hostnameOf(origin), origin }))
  return main === null ? surfaces : [{ hostname: main.hostname, origin: main.origin }, ...surfaces]
}
