import { gh, viewerLogin } from './github.js'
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

/** Whether gh failed because GitHub answered that the thing does not exist. */
const notFound = (e: unknown) => e instanceof Error && /HTTP 404|Not Found/i.test(e.message)

/**
 * Why deleting a branch asks: it is the default, it is protected, or someone else has an open PR
 * from it; null when it is a plain feature branch. When Seti cannot read it, it asks.
 */
export async function branchRisk(repo: string, branch: string): Promise<string | null> {
  if ((await defaultBranches(repo)).includes(branch)) {
    return 'the default branch'
  }
  try {
    const name = encodeURIComponent(branch)
    if ((await gh(['api', `repos/${repo}/branches/${name}`, '--jq', '.protected'])).trim() === 'true') {
      return 'a protected branch'
    }
    const authors = await gh([
      'pr',
      'list',
      '-R',
      repo,
      '--head',
      branch,
      '--state',
      'open',
      '--json',
      'author',
      '--jq',
      '.[].author.login',
    ])
    const me = (await viewerLogin()).toLowerCase()
    const other = authors.split('\n').find((login) => login.trim() !== '' && login.trim().toLowerCase() !== me)
    return other === undefined ? null : `with an open PR by ${other.trim()}`
  } catch (e) {
    return notFound(e) ? null : 'a branch Seti could not read'
  }
}

/** Whether a release uses the tag; true when Seti cannot tell, so deleting it asks. */
export async function tagReleased(repo: string, tag: string): Promise<boolean> {
  try {
    await gh(['api', `repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, '--jq', '.id'])
    return true
  } catch (e) {
    return !notFound(e)
  }
}
