import fs from 'node:fs'
import path from 'node:path'
import {
  DEFAULT_GITHUB_TOKEN,
  DEFAULT_PROFILE_ID,
  isGitHubOwner,
  type GitHubTokenMode,
  type StoredSecretName,
  type Task,
} from '@seti/shared'
import { SETI_HOME } from './config.js'
import { errorText } from './error-text.js'
import { appTokenFor, appTokenPicked, noteOwner, type AppAnswer } from './github-app-sign-in.js'
import { githubTokens, secret, secrets } from './secrets.js'

/** The env file that held the agent token before the secret store; imported once at startup. */
const LEGACY_AGENT_TOKEN_FILE = path.join(SETI_HOME, 'agent.env')

const ASSIGNMENT = /^(?:export\s+)?GH_TOKEN\s*=(.*)$/

const stripPairedQuotes = (value: string) => value.replace(/^(["'])(.*)\1$/, '$2')

/** GH_TOKEN from an env file, or null when the file or the variable is missing or empty. */
export function readTokenFile(file: string): string | null {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
  const value = text
    .split('\n')
    .map((line) => ASSIGNMENT.exec(line.trim())?.[1])
    .findLast((match) => match !== undefined)
  const token = value === undefined ? '' : stripPairedQuotes(value.trim())
  return token === '' ? null : token
}

/** Moves GH_TOKEN from agent.env into the secret store when the store has no agent token yet. */
export async function importAgentTokenFile(file: string = LEGACY_AGENT_TOKEN_FILE): Promise<void> {
  const token = readTokenFile(file)
  if (token !== null && (await secrets.importOnce(DEFAULT_GITHUB_TOKEN, token, file))) {
    process.stderr.write(`secrets: imported GH_TOKEN from ${file}; delete that file once Seti works without it\n`)
  }
}

/** Changes when a profile's GitHub token or App is set or cleared, so its sessions restart. */
export const agentTokenStamp = async (profileId: string = DEFAULT_PROFILE_ID) => githubTokens(profileId).stamp()

async function openToken(name: StoredSecretName): Promise<string | null> {
  try {
    return await secret(name)
  } catch (e) {
    process.stderr.write(`sandbox: ${errorText(e)}\n`)
    return null
  }
}

/** Whose GitHub token covers requests naming no owner: an older agent's first repo's, else none. */
export const tokenOwner = (task: Pick<Task, 'repos'>) => task.repos[0]?.slug.split('/')[0] ?? null

/** How a GitHub request may use the credential's App. */
export interface AgentTokenOptions {
  /** Whether the request itself names the owner; one Seti guessed never uses the App. */
  named?: boolean
  /** An owner-less GraphQL or search request, which the App may sign through one installation. */
  pick?: boolean
  /** The asking agent, whose latest owner breaks a tie between installations. */
  taskId?: string
}

async function viaApp(profileId: string, owner: string | null, options: AgentTokenOptions): Promise<AppAnswer> {
  if (owner !== null && options.named === true) {
    return appTokenFor(profileId, owner, options.taskId)
  }
  return options.pick === true ? appTokenPicked(profileId, options.taskId) : 'none'
}

/**
 * The sign-in the egress proxy puts on sandboxed agents' GitHub requests, never the gh login's:
 * the profile's token for the owner, else its GitHub App's installation token when the App is
 * installed on the owner the request names (or, for owner-less GraphQL and search, on the owner
 * it picks), else its default token; null when none opens. A failure of the App other than "not
 * installed" gives null, never the default token. A profile never falls back to another profile's
 * sign-in.
 */
export async function agentToken(
  profileId: string,
  owner: string | null = null,
  options: AgentTokenOptions = { named: owner !== null },
): Promise<string | null> {
  const { names } = githubTokens(profileId)
  const valid = owner !== null && isGitHubOwner(owner) ? owner : null
  const own = valid === null ? null : await openToken(names.owner(valid))
  if (own !== null) {
    if (options.named === true && options.taskId !== undefined && valid !== null) {
      await noteOwner(profileId, valid, options.taskId)
    }
    return own
  }
  const app = await viaApp(profileId, valid, options)
  if (app === 'refused') {
    return null
  }
  return app === 'none' ? openToken(names.token) : app.token
}

/** Whether the Default profile has a GitHub token or App; one that will not open still counts. */
export async function githubTokenMode(): Promise<GitHubTokenMode> {
  return (await agentTokenStamp()) === null ? 'none' : 'agent'
}
