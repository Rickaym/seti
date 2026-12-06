import { gh } from './github.js'
import { cache } from './redis.js'

const HOUR_S = 60 * 60

/** The branches a push to a repository whose default Seti cannot read is taken to reach. */
const USUAL_DEFAULTS = ['main', 'master']

/** A repository's default branch as the host's gh reads it, cached an hour; the usual names else. */
export async function defaultBranches(repo: string): Promise<string[]> {
  try {
    const name = await cache.remember(`gh:default:${repo.toLowerCase()}`, HOUR_S, async () =>
      (await gh(['api', `repos/${repo}`, '--jq', '.default_branch'])).trim(),
    )
    return name === '' ? USUAL_DEFAULTS : [name]
  } catch {
    return USUAL_DEFAULTS
  }
}

const NODE_QUERY = 'query($id: ID!) { node(id: $id) { ... on PullRequest { number repository { nameWithOwner } } } }'

/** The repository and number of a pull request GraphQL names by node id, or null. */
export async function pullOfNode(node: string): Promise<{ repo: string; number: number } | null> {
  try {
    const line = await cache.remember(`gh:pr-node:${node}`, HOUR_S, async () =>
      (
        await gh([
          'api',
          'graphql',
          '-f',
          `query=${NODE_QUERY}`,
          '-f',
          `id=${node}`,
          '--jq',
          '"\\(.data.node.repository.nameWithOwner) \\(.data.node.number)"',
        ])
      ).trim(),
    )
    const [repo = '', number = ''] = line.split(' ')
    return /^[\w.-]+\/[\w.-]+$/.test(repo) && /^\d+$/.test(number) ? { repo, number: Number(number) } : null
  } catch {
    return null
  }
}
