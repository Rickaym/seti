import type { MiddlewareHandler } from 'hono'

const REVALIDATED = new Set(['/manifest.webmanifest', '/sw.js'])

/** The shell, manifest and service worker revalidate on every load; hashed assets never change. */
export const cacheHeaders: MiddlewareHandler = async (c, next) => {
  await next()
  const html = c.res.headers.get('content-type')?.startsWith('text/html') === true
  if (html || REVALIDATED.has(c.req.path)) {
    c.res.headers.set('Cache-Control', 'no-cache')
  } else if (c.req.path.startsWith('/assets/') && c.res.status === 200) {
    c.res.headers.set('Cache-Control', 'public, max-age=31536000, immutable')
  }
}
