import { z } from 'zod'
import { returnPath } from './mcp.js'

const LOWER_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/

/** A host name with a top-level domain of letters: never an address, a port or a wildcard. */
const HOST_NAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

/** An API path: plain segments of unreserved characters, so nothing in it decodes to another path. */
const API_PATH = /^(?:\/[A-Za-z0-9._~-]+){1,12}$/

/** Whether a text is an https endpoint on a host name, with no query, fragment or credentials. */
function endpointProblem(text: string): string | null {
  if (!URL.canParse(text)) {
    return 'An endpoint is an absolute https URL'
  }
  const url = new URL(text)
  if (url.protocol !== 'https:' || !HOST_NAME.test(url.hostname) || url.port !== '') {
    return 'An endpoint is https on a host name, with no port'
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    return 'An endpoint has no credentials, query or fragment'
  }
  return url.href === text ? null : 'Write the endpoint in its plain form, such as https://example.com/token'
}

const endpoint = z
  .string()
  .max(300)
  .superRefine((text, ctx) => {
    const problem = endpointProblem(text)
    if (problem !== null) {
      ctx.addIssue({ code: 'custom', message: problem })
    }
  })

const apiPath = z
  .string()
  .max(300)
  .regex(API_PATH, 'A path is like /v1/me/player, of letters, digits and . _ ~ -')
  .refine((path) => !path.split('/').some((part) => part === '.' || part === '..'), 'A path has no . or .. part')

/** One path a provider's grant reads, and the query parameters a mod may send with it. */
const readablePath = z.strictObject({
  path: apiPath,
  query: z
    .array(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'A query parameter is like additional_types'))
    .max(10)
    .default([]),
})

/** A folder of images on its own host, such as album covers: plain segments ending in a slash. */
const imageFolder = z
  .string()
  .max(100)
  .regex(/^(?:\/[A-Za-z0-9._~-]+){1,6}\/$/, 'An image folder is like /image/, of letters, digits and . _ ~ -')
  .refine((path) => !path.split('/').some((part) => part === '.' || part === '..'), 'A folder has no . or .. part')

/**
 * Where a provider's answers point to images, such as Spotify's album covers on i.scdn.co: one
 * host and one folder whose files a mod may GET with no token through `oauth.image`.
 */
const imageHost = z.strictObject({
  host: z.string().regex(HOST_NAME, 'Name the image host, such as i.example.com'),
  folder: imageFolder,
})

/** A sign-in the control room runs and holds for a mod, and the GET paths it may read with it. */
export const modOauthProvider = z.strictObject({
  id: z.string().min(2).max(30).regex(LOWER_ID, 'A provider id is lowercase words joined by -'),
  label: z.string().trim().min(1).max(40),
  authorize: endpoint,
  token: endpoint,
  /** The provider's RFC 7009 revocation endpoint, where it offers one; Disconnect calls it. */
  revoke: endpoint.optional(),
  scopes: z
    .array(z.string().regex(/^[A-Za-z0-9._:-]{1,80}$/, 'A scope is letters, digits and . _ : -'))
    .min(1)
    .max(10),
  api: z.string().regex(HOST_NAME, 'Name the API host, such as api.example.com'),
  paths: z
    .array(readablePath)
    .min(1)
    .max(10)
    .refine((paths) => new Set(paths.map((one) => one.path)).size === paths.length, 'Name each path once'),
  images: imageHost.optional(),
})
export type ModOauthProvider = z.output<typeof modOauthProvider>

/** Capabilities that read through the user's own sign-ins, so the mod is the user's alone. */
export const USER_ALONE_CAPABILITIES: ReadonlySet<string> = new Set(['mcp.read', 'oauth.read'])

function pathWords(api: string, { path, query }: { path: string; query: readonly string[] }): string {
  const url = `GET https://${api}${path}`
  return query.length > 0 ? `${url} with ${query.join(', ')}` : url
}

/**
 * A provider as consent names it: its label, the scopes its sign-in asks for, where the user
 * signs in and every URL a read may GET, so widening any of them shows as a change.
 */
export function oauthProviderWords(provider: ModOauthProvider): string {
  const signIn = new URL(provider.authorize).hostname
  const tokens = new URL(provider.token).hostname
  const where = tokens === signIn ? `sign-in at ${signIn}` : `sign-in at ${signIn}, tokens at ${tokens}`
  const urls = provider.paths.map((one) => pathWords(provider.api, one)).join(', ')
  const images =
    provider.images === undefined ? '' : `; images from https://${provider.images.host}${provider.images.folder}`
  return `${provider.label} (scopes ${provider.scopes.join(', ')}; ${where}; only ${urls}${images})`
}

/** The providers an oauth.read grant names. */
export const modOauthProviders = z
  .array(modOauthProvider)
  .min(1)
  .max(5)
  .refine((providers) => new Set(providers.map((one) => one.id)).size === providers.length, 'Name each provider once')

/** The mod and the provider a sign-in route acts on. */
export const modOauthParams = z.strictObject({
  mod: z.string().min(2).max(40).regex(LOWER_ID),
  provider: z.string().min(2).max(30).regex(LOWER_ID),
})

/** The OAuth client ID the user registered with the provider; null clears it and signs out. */
export const modOauthClientInput = z.strictObject({
  client_id: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._~-]{8,200}$/, 'A client ID is 8 to 200 letters, digits and . _ ~ -')
    .nullable(),
})
export type ModOauthClientInput = z.infer<typeof modOauthClientInput>

/** Where Seti sends the browser after a sign-in: one of its own pages. */
export const modOauthSignInInput = z.strictObject({ return_to: returnPath.optional() })
export type ModOauthSignInInput = z.infer<typeof modOauthSignInInput>

/** A provider's sign-in as the user's settings show it; never a token or the client ID itself. */
export interface ModOauthStatus {
  mod: string
  provider: string
  label: string
  client_id_set: boolean
  connected: boolean
  /** Seti holds a sign-in made for an earlier grant of the mod, which it no longer uses. */
  grant_changed: boolean
  /** What connecting allows, in the words consent uses. */
  asks: string
  /** Seti's callback on the address this page is on; null when Seti cannot tell that address. */
  redirect_uri: string | null
}

export interface ModOauthSignInStart {
  authorization_url: string
}
