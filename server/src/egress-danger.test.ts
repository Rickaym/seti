import type { EgressWrite } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { dangerHeadline } from './egress-danger-words.js'
import { readGraphql } from './egress-graphql.js'
import { classifyGitHub, settleWithBody } from './egress-writes.js'

const json = (value: unknown) => Buffer.from(JSON.stringify(value))

/** The write the proxy reads for a request, with its body where the route needs one. */
function written(method: string, path: string, body?: unknown): EgressWrite | null {
  const classified = classifyGitHub('api.github.com', method, path)
  if (classified.read) {
    return null
  }
  const { write, need } = classified
  const read = body === undefined ? null : json(body)
  return need === null ? write : settleWithBody(write, need, read)
}

const kindOf = (method: string, path: string, body?: unknown) => written(method, path, body)?.danger?.kind ?? null

describe('destructive GitHub changes the proxy reads', () => {
  it.each([
    ['DELETE', '/repos/acme/web', undefined, 'repo_delete'],
    ['PATCH', '/repos/acme/web', { visibility: 'public' }, 'visibility'],
    ['PATCH', '/repos/acme/web', { private: false }, 'visibility'],
    ['DELETE', '/repos/acme/web/git/refs/heads/feat/x', undefined, 'branch_delete'],
    ['DELETE', '/repos/acme/web/git/refs/tags/v1', undefined, 'tag_delete'],
    ['PUT', '/repos/acme/web/branches/main/protection', {}, 'protection'],
    ['DELETE', '/repos/acme/web/branches/main/protection/required_status_checks', undefined, 'protection'],
    ['POST', '/repos/acme/web/rulesets', {}, 'protection'],
    ['PUT', '/repos/acme/web/rulesets/4', {}, 'protection'],
    ['PUT', '/repos/acme/web/collaborators/dana', {}, 'access'],
    ['DELETE', '/repos/acme/web/collaborators/dana', undefined, 'access'],
    ['PUT', '/orgs/acme/teams/core/repos/acme/web', {}, 'access'],
    ['POST', '/repos/acme/web/releases', { tag_name: 'v2' }, 'release_publish'],
    ['PATCH', '/repos/acme/web/releases/9', { draft: false }, 'release_publish'],
    ['DELETE', '/repos/acme/web/releases/9', undefined, 'release_delete'],
    ['DELETE', '/repos/acme/web/releases/assets/3', undefined, 'release_delete'],
    ['DELETE', '/orgs/acme/packages/npm/web', undefined, 'package_delete'],
    ['DELETE', '/user/packages/container/web/versions/7', undefined, 'package_delete'],
    ['PUT', '/repos/acme/web/actions/secrets/NPM_TOKEN', {}, 'secret'],
    ['DELETE', '/repos/acme/web/environments/prod/secrets/KEY', undefined, 'secret'],
    ['PUT', '/orgs/acme/actions/secrets/NPM_TOKEN', {}, 'secret'],
    ['POST', '/repos/acme/web/actions/variables', {}, 'variable'],
    ['PATCH', '/repos/acme/web/actions/variables/REGION', {}, 'variable'],
    ['POST', '/repos/acme/web/keys', {}, 'deploy_key'],
    ['DELETE', '/repos/acme/web/keys/5', undefined, 'deploy_key'],
    ['POST', '/repos/acme/web/hooks', {}, 'webhook'],
    ['PATCH', '/orgs/acme/hooks/2/config', {}, 'webhook'],
  ])('%s %s is a destructive change (%s)', (method, path, body, kind) => {
    expect(kindOf(method, path, body)).toBe(kind)
  })

  it.each([
    ['PATCH', '/repos/acme/web', { description: 'New words' }],
    ['POST', '/repos/acme/web/releases', { tag_name: 'v2', draft: true }],
    ['PATCH', '/repos/acme/web/releases/9', { draft: true }],
    ['POST', '/repos/acme/web/git/refs', { ref: 'refs/heads/feat/y' }],
    ['POST', '/repos/acme/web/issues/1/labels', {}],
    ['POST', '/repos/acme/web/actions/workflows/3/dispatches', {}],
  ])('%s %s is ordinary', (method, path, body) => {
    expect(written(method, path, body)).toMatchObject({ danger: null })
  })

  it('keeps the ask for a repository change whose body it cannot read', () => {
    expect(kindOf('PATCH', '/repos/acme/web')).toBe('visibility')
  })

  it("reads GraphQL's destructive mutations", () => {
    const body = (query: string) => json({ query, variables: { input: {} } })
    const graphql = written('POST', '/graphql')
    if (graphql === null) {
      throw new Error('GraphQL read as a read')
    }
    for (const [mutation, kind] of [
      ['deleteRef', 'branch_delete'],
      ['createBranchProtectionRule', 'protection'],
      ['deleteRepositoryRuleset', 'protection'],
      ['updateTeamsRepository', 'access'],
      ['deletePackageVersion', 'package_delete'],
    ] as const) {
      const settled = settleWithBody(
        graphql,
        'graphql',
        body(`mutation M($input: X!) { ${mutation}(input: $input) { clientMutationId } }`),
      )
      expect(settled?.danger?.kind).toBe(kind)
    }
    expect(readGraphql(body('mutation { addComment(input: {}) { clientMutationId } }'))).toMatchObject({ reads: false })
    expect(
      settleWithBody(graphql, 'graphql', body('mutation { addComment(input: {}) { clientMutationId } }'))?.danger,
    ).toBeNull()
  })

  it('words each change with what it changes', () => {
    const say = (method: string, path: string, body?: unknown) => {
      const write = written(method, path, body)
      const danger = write?.danger ?? null
      return write === null || danger === null ? null : dangerHeadline(danger, write.repo, write.method)
    }
    expect(say('DELETE', '/repos/acme/web')).toBe('Delete the repository acme/web')
    expect(say('PATCH', '/repos/acme/web', { visibility: 'public' })).toBe('Make acme/web public')
    expect(say('PUT', '/repos/acme/web/branches/main/protection', {})).toBe(
      'Change branch protection of main on acme/web',
    )
    expect(say('PUT', '/repos/acme/web/collaborators/dana', {})).toBe('Give dana access to acme/web')
    expect(say('DELETE', '/repos/acme/web/collaborators/dana')).toBe('Take dana off acme/web')
    expect(say('POST', '/repos/acme/web/releases', { tag_name: 'v2' })).toBe('Publish release v2 on acme/web')
    expect(say('PUT', '/repos/acme/web/actions/secrets/NPM_TOKEN', {})).toBe('Set the secret NPM_TOKEN on acme/web')
    expect(say('DELETE', '/repos/acme/web/keys/5')).toBe('Remove a deploy key from acme/web')
  })
})
