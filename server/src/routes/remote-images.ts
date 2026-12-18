import { remoteImageInput } from '@seti/shared'
import { Hono } from 'hono'
import { userAtSeti } from '../ea-guard.js'
import { ok, validJson } from '../http.js'
import { loadRemoteImage } from '../remote-image.js'

/** Only the user's own click loads an image from outside, refused before anything is fetched. */
const userClick = userAtSeti(
  'load images from outside Seti; only the user does that, by clicking one',
  'Only the user loads an image from outside Seti, by clicking it in Seti',
)

/** One image from outside that the user clicked in text Seti shows, fetched by Seti. */
export const remoteImageRoutes = new Hono().post('/', userClick, validJson(remoteImageInput), async (c) =>
  ok(c, await loadRemoteImage(c.req.valid('json').url)),
)
