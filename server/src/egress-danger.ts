import type { EgressDanger, EgressWrite } from '@seti/shared'
import { parsed } from './egress-graphql.js'
import { branchOf } from './egress-path.js'
import { repoTail } from './egress-repo-path.js'

type Danger = NonNullable<EgressWrite['danger']>

/** Whether a route needs the request's body before Seti can tell if it is destructive. */
export type DangerBody = 'visibility' | 'release' | null

interface Route {
  methods: readonly string[]
  shape: RegExp
  kind: EgressDanger
  body?: DangerBody
}

const ANY_WRITE = ['POST', 'PUT', 'PATCH', 'DELETE']

/** Destructive REST routes after /repos/<owner>/<repo>, or after the root for org and user ones. */
const REPO_ROUTES: readonly Route[] = [
  { methods: ['DELETE'], shape: /^$/, kind: 'repo_delete' },
  { methods: ['PATCH'], shape: /^$/, kind: 'visibility', body: 'visibility' },
  { methods: ['DELETE'], shape: /^\/git\/refs\/heads\/(.+)$/, kind: 'branch_delete' },
  { methods: ['DELETE'], shape: /^\/git\/refs\/tags\/(.+)$/, kind: 'tag_delete' },
  { methods: ANY_WRITE, shape: /^\/branches\/([^/]+)\/protection(?:\/.*)?$/, kind: 'protection' },
  { methods: ANY_WRITE, shape: /^\/rulesets(?:\/(\d+))?$/, kind: 'protection' },
  { methods: ['PUT', 'DELETE'], shape: /^\/collaborators\/([^/]+)$/, kind: 'access' },
  { methods: ['POST'], shape: /^\/releases$/, kind: 'release_publish', body: 'release' },
  { methods: ['PATCH'], shape: /^\/releases\/(\d+)$/, kind: 'release_publish', body: 'release' },
  { methods: ['DELETE'], shape: /^\/releases\/(?:assets\/)?(\d+)$/, kind: 'release_delete' },
  {
    methods: ANY_WRITE,
    shape: /^\/(?:environments\/[^/]+|actions|dependabot|codespaces)\/secrets\/([^/]+)$/,
    kind: 'secret',
  },
  { methods: ANY_WRITE, shape: /^\/(?:environments\/[^/]+|actions)\/variables(?:\/([^/]+))?$/, kind: 'variable' },
  { methods: ['POST', 'DELETE'], shape: /^\/keys(?:\/(\d+))?$/, kind: 'deploy_key' },
  { methods: ANY_WRITE, shape: /^\/hooks(?:\/(\d+)(?:\/.*)?)?$/, kind: 'webhook' },
]

const ROOT_ROUTES: readonly Route[] = [
  { methods: ['PUT', 'DELETE'], shape: /^\/orgs\/[^/]+\/teams\/[^/]+\/repos\/([^/]+\/[^/]+)$/, kind: 'access' },
  {
    methods: ['DELETE'],
    shape: /^\/(?:orgs\/[^/]+|users?\/?[^/]*)\/packages\/[^/]+\/([^/]+)(?:\/versions\/\d+)?$/,
    kind: 'package_delete',
  },
  {
    methods: ANY_WRITE,
    shape: /^\/orgs\/[^/]+\/(?:actions|dependabot|codespaces)\/secrets\/([^/]+)(?:\/.*)?$/,
    kind: 'secret',
  },
  { methods: ANY_WRITE, shape: /^\/orgs\/[^/]+\/actions\/variables(?:\/([^/]+))?(?:\/.*)?$/, kind: 'variable' },
  { methods: ANY_WRITE, shape: /^\/orgs\/[^/]+\/hooks(?:\/(\d+)(?:\/.*)?)?$/, kind: 'webhook' },
]

/** A destructive REST route the request takes, and the body it needs to be sure; null for none. */
export function restDanger(method: string, path: string): { danger: Danger; body: DangerBody } | null {
  const rest = repoTail(path)
  const routes: [readonly Route[], string | null][] = [
    [REPO_ROUTES, rest],
    [ROOT_ROUTES, path],
  ]
  for (const [table, tail] of routes) {
    for (const route of tail === null ? [] : table) {
      const match = route.methods.includes(method) ? route.shape.exec(tail ?? '') : null
      if (match !== null) {
        return {
          danger: { kind: route.kind, target: match[1] === undefined ? null : branchOf(match[1]), detail: null },
          body: route.body ?? null,
        }
      }
    }
  }
  return null
}

/** What a repository's `private` flag makes it, or undefined when the body leaves it alone. */
const privacy = (flag: unknown) => {
  if (flag === undefined) {
    return undefined
  }
  return flag === true ? 'private' : 'public'
}

const field = (json: unknown, key: string): unknown =>
  typeof json === 'object' && json !== null && key in json ? (json as Record<string, unknown>)[key] : undefined

/**
 * The danger once the body is read: a repository change asks only when it changes visibility,
 * a release only when it publishes. A body Seti cannot read keeps the ask.
 */
export function dangerWithBody(danger: Danger, body: DangerBody, read: Buffer | null): Danger | null {
  const json = read === null ? undefined : parsed(read)
  if (json === null || json === undefined) {
    return danger
  }
  if (body === 'visibility') {
    const visibility = field(json, 'visibility') ?? privacy(field(json, 'private'))
    return typeof visibility === 'string' ? { ...danger, detail: visibility } : null
  }
  const tag = field(json, 'tag_name')
  return field(json, 'draft') === true ? null : { ...danger, detail: typeof tag === 'string' ? tag : null }
}

/** GraphQL mutations that make one of the destructive changes. */
const MUTATIONS: Readonly<Record<string, EgressDanger>> = {
  deleteRef: 'branch_delete',
  createBranchProtectionRule: 'protection',
  updateBranchProtectionRule: 'protection',
  deleteBranchProtectionRule: 'protection',
  createRepositoryRuleset: 'protection',
  updateRepositoryRuleset: 'protection',
  deleteRepositoryRuleset: 'protection',
  updateTeamsRepository: 'access',
  deletePackageVersion: 'package_delete',
}

/** The destructive change a GraphQL request's mutations make, if any. */
export function graphqlDanger(mutations: readonly string[]): Danger | null {
  const found = mutations.find((name) => name in MUTATIONS)
  const kind = found === undefined ? undefined : MUTATIONS[found]
  return kind === undefined ? null : { kind, target: null, detail: found ?? null }
}
