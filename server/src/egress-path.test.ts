import { describe, expect, it } from 'vitest'
import { UNNAMED_MERGE } from './egress-graphql.js'
import { branchPath, formOverrides, overridesMethod, routePath, sendsForm } from './egress-path.js'
import { classifyGitHub } from './egress-writes.js'

describe('a GitHub request path as the router reads it', () => {
  it('squeezes slashes, drops dot segments and a trailing slash, and decodes plain characters only', () => {
    expect(routePath('/repos/o//r/pulls/12/merge/')).toBe('/repos/o/r/pulls/12/merge')
    expect(routePath('/repos/o/r/./pulls/x/../12/merge')).toBe('/repos/o/r/pulls/12/merge')
    expect(routePath('/repos/o/r/pulls/12/%6Derge')).toBe('/repos/o/r/pulls/12/merge')
    expect(routePath('/repos/o/r/git/refs/heads/feat%2Fx')).toBe('/repos/o/r/git/refs/heads/feat%2Fx')
    expect(branchPath('release/1.0')).toBe('release/1.0')
    expect(branchPath('feat/a b')).toBe('feat/a%20b')
  })
})

describe('a GitHub write spelled otherwise than plainly', () => {
  it.each([
    ['PUT', '/repos/o/r/pulls/12/merge/'],
    ['PUT', '/repos/o//r/pulls/12/merge'],
    ['PUT', '//repos/o/r/pulls/12/merge'],
    ['PUT', '/repos/o/r/pulls/12/%6derge'],
    ['PUT', '/repos/o/r/pulls/12/./merge'],
    ['PUT', '/Repos/o/r/Pulls/12/Merge'],
    ['POST', '/graphql/'],
    ['POST', '/GraphQL'],
    ['POST', '/repos/o/r/%6Derges'],
    ['DELETE', '/repos/o/r/'],
  ])('asks about %s %s as a merge Seti cannot name, reading no body', (method, at) => {
    const read = classifyGitHub('api.github.com', method, at)
    expect(read).toMatchObject({ read: false, need: null, write: { merge: UNNAMED_MERGE } })
  })

  it.each([
    ['GET', '/graphql?query=mutation%20%7B%20x%20%7D'],
    ['POST', '/graphql?query=mutation%20%7B%20x%20%7D'],
    ['POST', '/graphql/?operationName=x'],
  ])('asks about %s %s, whose query string GitHub may read, as a merge', (method, at) => {
    expect(classifyGitHub('API.GitHub.com', method, at)).toMatchObject({ read: false, write: { merge: UNNAMED_MERGE } })
  })

  it.each([
    ['POST', '/acme/web.git//git-receive-pack'],
    ['POST', '/acme/web.git/git-receive-pack/'],
    ['POST', '/acme/web.git/Git-Receive-Pack'],
  ])('asks about a push to %s %s as a merge, whose refs it does not read', (method, at) => {
    expect(classifyGitHub('github.com', method, at)).toMatchObject({
      read: false,
      need: null,
      write: { merge: UNNAMED_MERGE },
    })
  })

  it('reads plain spellings as before: a merge by number, a branch with an escaped slash, reads', () => {
    expect(classifyGitHub('api.github.com', 'PUT', '/repos/o/r/pulls/12/merge')).toMatchObject({
      need: 'merge',
      write: { merge: { number: 12 } },
    })
    expect(classifyGitHub('api.github.com', 'DELETE', '/repos/o/r/git/refs/heads/feat%2Fx')).toMatchObject({
      read: false,
      write: { merge: null, danger: { kind: 'branch_delete', target: 'feat/x' } },
    })
    expect(classifyGitHub('api.github.com', 'GET', '/repos/o/r/pulls/12/')).toEqual({ read: true })
    expect(classifyGitHub('api.github.com', 'POST', '/graphql')).toMatchObject({ need: 'graphql' })
    expect(classifyGitHub('github.com', 'POST', '/acme/web.git/git-receive-pack')).toMatchObject({ need: 'pack' })
  })
})

describe('a request that could be read as another method', () => {
  it('names an override header or a _method parameter in its head', () => {
    expect(overridesMethod('/repos/o/r/pulls/1', { 'x-http-method-override': 'PUT' })).toBe(true)
    expect(overridesMethod('/repos/o/r/pulls/1', { 'x-http-method': 'DELETE' })).toBe(true)
    expect(overridesMethod('/repos/o/r/pulls/1/merge?%5Fmethod=PUT', {})).toBe(true)
    expect(overridesMethod('/repos/o/r/pulls/1', { 'content-type': 'application/json' })).toBe(false)
  })

  it('names a _method field in a form body to the API, or one it did not read; JSON sent as a form passes', () => {
    const form = { 'content-type': 'application/x-www-form-urlencoded' }
    expect(sendsForm('api.github.com', form)).toBe(true)
    expect(sendsForm('uploads.github.com', { 'content-type': 'multipart/form-data' })).toBe(false)
    expect(formOverrides(Buffer.from('_method=PUT&merge_method=squash'))).toBe(true)
    expect(formOverrides(Buffer.from('--b\r\nContent-Disposition: form-data; name="_method"\r\n\r\nPUT'))).toBe(true)
    expect(formOverrides(null)).toBe(true)
    expect(formOverrides(Buffer.from('{"body":"hi"}'))).toBe(false)
  })
})
