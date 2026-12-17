import {
  describeCapability,
  diffCapabilities,
  manifestProblem,
  modCapability,
  modManifest,
  needsConsent,
  type ModManifestInput,
} from '@seti/shared'
import { describe, expect, it } from 'vitest'

const PROVIDER = {
  id: 'spotify',
  label: 'Spotify',
  authorize: 'https://accounts.spotify.com/authorize',
  token: 'https://accounts.spotify.com/api/token',
  scopes: ['user-read-currently-playing'],
  api: 'api.spotify.com',
  paths: [{ path: '/v1/me/player/currently-playing', query: ['additional_types'] }],
}

const GRANT = { name: 'oauth.read', providers: [PROVIDER] }

const base: ModManifestInput = {
  id: 'listening',
  name: 'Listening',
  version: '1.0.0',
  seti: '^1.49',
  description: 'Shows what plays',
}

const capabilityError = (input: unknown) => {
  const parsed = modCapability.safeParse(input)
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? 'invalid')
}

const withProvider = (change: Record<string, unknown>) => ({
  name: 'oauth.read',
  providers: [{ ...PROVIDER, ...change }],
})

describe('a manifest that asks for oauth.read', () => {
  it('takes a provider with https endpoints, scopes, an API host and exact GET paths', () => {
    expect(capabilityError(GRANT)).toBeNull()
    const parsed = modManifest.parse({ ...base, securitySensitive: true, capabilities: [GRANT] })
    expect(parsed.capabilities[0]).toEqual(GRANT)
  })

  it('takes one image host and folder, and refuses a folder that could reach elsewhere', () => {
    expect(capabilityError(withProvider({ images: { host: 'i.scdn.co', folder: '/image/' } }))).toBeNull()
    for (const images of [
      { host: 'i.scdn.co', folder: '/image' },
      { host: 'i.scdn.co', folder: '/image/../v1/' },
      { host: 'i.scdn.co', folder: '/im age/' },
      { host: '127.0.0.1', folder: '/image/' },
      { host: 'i.scdn.co:8443', folder: '/image/' },
      { host: 'i.scdn.co', folder: '/image/', more: true },
    ]) {
      expect(capabilityError(withProvider({ images })), JSON.stringify(images)).not.toBeNull()
    }
  })

  it('must be security-sensitive, so only the user turns it on or changes it', () => {
    const parsed = modManifest.safeParse({ ...base, capabilities: [GRANT] })
    expect(parsed.success ? null : parsed.error.issues[0]?.message).toBe(
      'A mod that asks for oauth.read sets securitySensitive, so only the user turns it on or changes it',
    )
  })

  it('is refused to a third-party mod', () => {
    const manifest = modManifest.parse({ ...base, securitySensitive: true, capabilities: [GRANT] })
    expect(manifestProblem(manifest, 'third-party', new Set())).toBe(
      'Only mods bundled with Seti may ask for oauth.read',
    )
    expect(manifestProblem(manifest, 'bundled')).toBeNull()
  })

  it('is described by Seti with the provider, its scopes, where to sign in and every URL it reads', () => {
    expect(describeCapability(modCapability.parse(GRANT))).toBe(
      'Reads Spotify (scopes user-read-currently-playing; sign-in at accounts.spotify.com; only GET ' +
        'https://api.spotify.com/v1/me/player/currently-playing with additional_types) through a sign-in Seti ' +
        'holds for you. Seti sends each request itself and the mod never sees your token.',
    )
  })

  it('names the token endpoint too when it sits on another host than the sign-in', () => {
    const grant = modCapability.parse(withProvider({ token: 'https://tokens.example.com/token' }))
    expect(describeCapability(grant)).toContain('sign-in at accounts.spotify.com, tokens at tokens.example.com;')
  })

  it.each<[string, Record<string, unknown>, string]>([
    // eslint-disable-next-line sonarjs/no-clear-text-protocols -- the plain http endpoint it must refuse
    ['a plain http endpoint', { token: 'http://accounts.spotify.com/api/token' }, 'https on a host name'],
    ['an address as endpoint', { authorize: 'https://10.0.0.1/authorize' }, 'https on a host name'],
    ['an endpoint with a port', { token: 'https://accounts.spotify.com:8443/api/token' }, 'with no port'],
    ['an endpoint with a query', { authorize: 'https://accounts.spotify.com/authorize?x=1' }, 'no credentials, query'],
    ['an endpoint with credentials', { token: 'https://u:p@accounts.spotify.com/token' }, 'no credentials'],
    ['an API host with a scheme', { api: 'https://api.spotify.com' }, 'Name the API host'],
    ['an API host with a port', { api: 'api.spotify.com:443' }, 'Name the API host'],
    ['an API address', { api: '127.0.0.1' }, 'Name the API host'],
    ['a wildcard API host', { api: '*.spotify.com' }, 'Name the API host'],
    ['no scopes', { scopes: [] }, 'expected array to have >=1 items'],
    ['a scope with a space', { scopes: ['read write'] }, 'A scope is letters'],
    ['an absolute URL as path', { paths: [{ path: 'https://evil.example/v1' }] }, 'A path is like'],
    ['a relative path', { paths: [{ path: 'v1/me' }] }, 'A path is like'],
    ['a .. part', { paths: [{ path: '/v1/../admin' }] }, 'no . or .. part'],
    ['an encoded slash', { paths: [{ path: '/v1/me%2Fplayer' }] }, 'A path is like'],
    ['a query in the path', { paths: [{ path: '/v1/me?x=1' }] }, 'A path is like'],
    ['an empty segment', { paths: [{ path: '/v1//me' }] }, 'A path is like'],
    ['a query name with symbols', { paths: [{ path: '/v1/me', query: ['a&b'] }] }, 'A query parameter is like'],
    ['the same path twice', { paths: [{ path: '/v1/me' }, { path: '/v1/me' }] }, 'Name each path once'],
  ])('refuses %s', (_what, change, message) => {
    expect(capabilityError(withProvider(change))).toContain(message)
  })

  it('names each provider once', () => {
    expect(capabilityError({ name: 'oauth.read', providers: [PROVIDER, PROVIDER] })).toBe('Name each provider once')
  })

  it('takes no client secret, redirect or extra field', () => {
    expect(capabilityError(withProvider({ clientSecret: 'x' }))).not.toBeNull()
    expect(capabilityError({ ...GRANT, hosts: ['api.spotify.com'] })).not.toBeNull()
  })
})

describe('an update to an oauth.read grant', () => {
  const held = modManifest.parse({ ...base, securitySensitive: true, capabilities: [GRANT] })
  const updated = (provider: Record<string, unknown>) =>
    modManifest.parse({ ...base, securitySensitive: true, capabilities: [withProvider(provider)] })

  it('needs no consent when the grant stays the same', () => {
    expect(needsConsent(diffCapabilities(held, updated({})))).toBe(false)
  })

  it.each<[string, Record<string, unknown>, string]>([
    ['a scope', { scopes: ['user-read-currently-playing', 'user-read-email'] }, 'user-read-email'],
    ['a path', { paths: [...PROVIDER.paths, { path: '/v1/me' }] }, 'GET https://api.spotify.com/v1/me'],
    ['a query name', { paths: [{ path: PROVIDER.paths[0]?.path, query: ['additional_types', 'market'] }] }, 'market'],
    ['another API host', { api: 'api.example.com' }, 'GET https://api.example.com/'],
    ['another sign-in page', { authorize: 'https://accounts.example.com/authorize' }, 'accounts.example.com'],
    ['another token endpoint', { token: 'https://accounts.example.com/api/token' }, 'tokens at accounts.example.com'],
  ])('asks for consent again on %s, naming the provider as it would be', (_what, change, shown) => {
    const diff = diffCapabilities(held, updated(change))
    expect(needsConsent(diff)).toBe(true)
    expect(diff.widened.map((entry) => entry.text).join(' ')).toContain(shown)
  })
})
