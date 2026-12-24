import {
  AWS_SETTINGS_DEFAULT,
  DEFAULT_PROFILE_ID,
  type AccessKind,
  type AuditDetail,
  type AuditKind,
  type AwsSettings,
  type CredentialProfile,
  type CredentialsOverview,
  type GitHubAppInput,
  type ProfileAppSummary,
  type ProfileSummary,
  type TaskAccessInput,
} from '@seti/shared'
import { accessCatalog, overridesOf } from './agent-access.js'
import { audit } from './audit.js'
import { awsHostRole } from './aws-credentials.js'
import { tasks } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { clearApp, profileGitHub, storeApp, testApp } from './github-app-sign-in.js'
import { HttpError } from './http.js'
import { watchToolChanges } from './inherited-tools.js'
import { connectionsNow } from './live-connections.js'
import { enabledMcp } from './mcp-selection.js'
import { enabledPlugins } from './plugins.js'
import { sshKeysChanged } from './proxy-owner.js'
import { githubTokens } from './secrets.js'
import { profileSshHosts, setSetHost } from './ssh.js'
import { connectionRows } from './store/connections.js'
import { credentialAccess, credentialHosts } from './store/credential-access.js'
import { profiles, type ProfileRow } from './store/credentials.js'
import { signalWorkspaces } from './workspace/dir.js'

const isDefault = (id: string) => id === DEFAULT_PROFILE_ID

async function requireProfile(id: string): Promise<ProfileRow> {
  const profile = await profiles.get(id)
  if (profile === undefined) {
    throw new HttpError(404, 'No such credential')
  }
  return profile
}

/** A credential as the API shows it; `refresh` lets a stale GitHub App sign in in the background. */
async function view(profile: ProfileRow, refresh = true): Promise<CredentialProfile> {
  const [github, connections, agents, hosts, items, allowed] = await Promise.all([
    profileGitHub(profile.id, refresh),
    connectionRows.profileList(profile.id),
    profiles.agents(profile.id),
    profileSshHosts(profile.id),
    credentialAccess.all(profile.id),
    credentialHosts.list(profile.id),
  ])
  const access = { items: [...items], hosts: allowed }
  return { ...profile, builtin: isDefault(profile.id), github, connections, agents, ssh_hosts: hosts, access }
}

/** Every credential; the settings document passes false for `refresh`, never signing in to GitHub. */
export async function credentialsOverview(refresh = true): Promise<CredentialsOverview> {
  const list = await profiles.list()
  const region = list.find((profile) => isDefault(profile.id))?.aws.region ?? AWS_SETTINGS_DEFAULT.region
  const shown = await Promise.all(list.map(async (profile) => view(profile, refresh)))
  return { profiles: shown, host_role: await awsHostRole(region) }
}

async function profileView(id: string): Promise<CredentialProfile> {
  return view(await requireProfile(id))
}

/** The App as the credential list shows it; this read never signs in, whoever asks. */
async function appSummary(profileId: string): Promise<ProfileAppSummary | null> {
  const { app } = await profileGitHub(profileId, false)
  return app === null
    ? null
    : { name: app.name, bot: app.bot, owners: app.owners, error: app.error, checked_at: app.checked_at }
}

export async function profileSummaries(): Promise<ProfileSummary[]> {
  const [list, counts] = await Promise.all([profiles.list(), profiles.agentCounts()])
  return Promise.all(
    list.map(async (profile) => ({
      id: profile.id,
      name: profile.name,
      builtin: isDefault(profile.id),
      agents: counts.get(profile.id) ?? 0,
      access_items: (await credentialAccess.all(profile.id)).length + (await credentialHosts.list(profile.id)).length,
      github_app: await appSummary(profile.id),
    })),
  )
}

/** Names, hosts and settings only: never a secret value, token or mint result. */
async function auditProfile(
  kind: AuditKind,
  profile: { id: string; name: string },
  summary: string,
  detail: AuditDetail,
) {
  await audit.record({
    actor: 'user',
    kind,
    subject_type: 'credential_profile',
    subject_id: profile.id,
    summary,
    detail: { profile: profile.name, ...detail },
  })
}

const nameTaken = (e: unknown) => typeof e === 'object' && e !== null && 'code' in e && e.code === '23505'

export async function createProfile(name: string): Promise<CredentialProfile> {
  let created: ProfileRow
  try {
    created = await profiles.create(name)
  } catch (e) {
    throw nameTaken(e) ? new HttpError(409, `A credential named ${name} already exists`) : e
  }
  await auditProfile('system.profile_created', created, `Created the credential ${name}`, {})
  return view(created)
}

export async function renameProfile(id: string, name: string): Promise<CredentialProfile> {
  const before = await requireProfile(id)
  if (isDefault(id)) {
    throw new HttpError(409, 'Default keeps its name')
  }
  try {
    await profiles.rename(id, name)
  } catch (e) {
    throw nameTaken(e) ? new HttpError(409, `A credential named ${name} already exists`) : e
  }
  await auditProfile('system.profile_changed', { id, name }, `Renamed the credential ${before.name} to ${name}`, {
    change: 'renamed',
    previous_name: before.name,
  })
  return profileView(id)
}

/** Deletes a profile; its tasks fall back to Default and its GitHub tokens and App go with it. */
export async function deleteProfile(id: string): Promise<void> {
  const profile = await requireProfile(id)
  if (isDefault(id)) {
    throw new HttpError(409, 'Default cannot be deleted')
  }
  const agents = await profiles.agents(id)
  const hosts = await profileSshHosts(id)
  const refresh = await watchToolChanges({ profile: id }, enabledMcp, enabledPlugins)
  await profiles.remove(id)
  await clearApp(id)
  await githubTokens(id).clearAll()
  for (const agent of agents) {
    const task = await tasks.get(agent.id)
    if (task !== undefined) {
      await connectionsNow(task)
    }
  }
  await sshKeysChanged()
  await refresh()
  await auditProfile('system.profile_deleted', profile, `Deleted the credential ${profile.name}`, {
    agents_moved_to_default: agents.map((agent) => agent.title),
    ssh_hosts_removed: hosts,
  })
}

/** Bundles an ssh host into the set, or takes it out, for every agent using the set. */
export async function setProfileSshHost(id: string, alias: string, bundled: boolean): Promise<CredentialProfile> {
  await setSetHost(id, alias, bundled)
  return profileView(id)
}

export async function setProfileAws(id: string, aws: Omit<AwsSettings, 'updated_at'>): Promise<CredentialProfile> {
  const before = await requireProfile(id)
  await profiles.setAws(id, aws)
  const summary =
    aws.role_arn === null
      ? `Cleared the AWS role of the credential ${before.name}`
      : `Set the AWS role of the credential ${before.name} to ${aws.role_arn}`
  await auditProfile('system.profile_changed', before, summary, {
    change: 'aws',
    role_arn: aws.role_arn,
    previous_role_arn: before.aws.role_arn,
    external_id_set: aws.external_id !== null,
    external_id_changed: aws.external_id !== before.aws.external_id,
    region: aws.region,
    session_minutes: aws.session_minutes,
  })
  return profileView(id)
}

/** Sets or clears one GitHub token of a profile: the default one when owner is null. */
export async function setProfileGitHub(
  id: string,
  owner: string | null,
  value: string | null,
): Promise<CredentialProfile> {
  const profile = await requireProfile(id)
  const tokens = githubTokens(id)
  const which = owner === null ? 'the default GitHub token' : `the GitHub token for ${owner}`
  if (value === null) {
    const removed = owner === null ? await tokens.clearDefault() : await tokens.clearOwner(owner)
    if (!removed) {
      return view(profile)
    }
  } else if (owner === null) {
    await tokens.setDefault(value)
  } else {
    await tokens.setOwner(owner, value)
  }
  await profiles.touch(id)
  await audit.record({
    actor: 'user',
    kind: value === null ? 'system.secret_cleared' : 'system.secret_set',
    subject_type: 'credential_profile',
    subject_id: id,
    summary: `${value === null ? 'Cleared' : 'Set'} ${which} of the credential ${profile.name}`,
    detail: { profile: profile.name, name: 'github_agent_token', owner },
  })
  return profileView(id)
}

const APP_WHAT = "change a credential's GitHub App"

/** Sets or clears a credential's GitHub App; GitHub must accept the key before it is stored. */
export async function setProfileGitHubApp(id: string, input: GitHubAppInput | null): Promise<CredentialProfile> {
  refuseDelegates(APP_WHAT)
  const profile = await requireProfile(id)
  let clientId: string | null
  if (input === null) {
    const cleared = await clearApp(id)
    if (!cleared.removed) {
      return view(profile)
    }
    clientId = cleared.clientId
  } else {
    await storeApp(id, input)
    clientId = input.client_id
  }
  await profiles.touch(id)
  const app = clientId === null ? 'the GitHub App' : `the GitHub App ${clientId}`
  await audit.record({
    actor: 'user',
    kind: input === null ? 'system.secret_cleared' : 'system.secret_set',
    subject_type: 'credential_profile',
    subject_id: id,
    summary: `${input === null ? 'Cleared' : 'Set'} ${app} of the credential ${profile.name}`,
    detail: { profile: profile.name, name: 'github_app', client_id: clientId },
  })
  return profileView(id)
}

/** Signs in as the credential's App again and shows what GitHub said, or why it refused. */
export async function testProfileGitHubApp(id: string): Promise<CredentialProfile> {
  refuseDelegates(APP_WHAT)
  const profile = await requireProfile(id)
  if (!(await testApp(id))) {
    throw new HttpError(404, `The credential ${profile.name} has no GitHub App`)
  }
  return view(profile)
}

const KIND_NAME: Record<AccessKind, string> = {
  ssh: 'the ssh host',
  nethost: 'the network host',
  aws: 'AWS',
  mcp: 'the MCP server',
  pack: 'the context pack',
  plugin: 'the plugin',
}

const onOff = (on: boolean) => (on ? 'on' : 'off')

/** How many of the credential's agents follow it on the item, having no choice of their own. */
async function followers(profileId: string, kind: AccessKind, id: string): Promise<number> {
  const agents = await profiles.agents(profileId)
  const own = await Promise.all(agents.map(async (agent) => (await overridesOf(agent.id, kind))[id]))
  return own.filter((choice) => choice === undefined).length
}

async function applied(profileId: string, kind: AccessKind | null): Promise<void> {
  await profiles.touch(profileId)
  signalWorkspaces('task')
  if (kind === 'ssh') {
    await sshKeysChanged()
  }
}

/** Sets one item of a credential's access set, or with null drops it; refresh inherited tools. */
export async function setProfileAccess(id: string, change: TaskAccessInput): Promise<CredentialProfile> {
  refuseDelegates("change a credential's access")
  const profile = await requireProfile(id)
  const item = (await accessCatalog()).find((entry) => entry.kind === change.kind && entry.id === change.id)
  if (item === undefined) {
    throw new HttpError(404, `No ${KIND_NAME[change.kind]} ${change.id}`)
  }
  const refresh =
    change.kind === 'mcp' || change.kind === 'plugin'
      ? await watchToolChanges({ profile: id }, enabledMcp, enabledPlugins)
      : null
  if (!(await credentialAccess.set(id, change.kind, change.id, change.enabled))) {
    return view(profile)
  }
  await applied(id, change.kind)
  await refresh?.()
  const what = change.kind === 'aws' ? 'AWS' : `${KIND_NAME[change.kind]} ${item.name}`
  const state = change.enabled === null ? 'the default' : onOff(change.enabled)
  await auditProfile('system.profile_changed', profile, `Set ${what} to ${state} in the credential ${profile.name}`, {
    change: 'access_item',
    access: change.kind,
    item: change.id,
    name: item.name,
    enabled: change.enabled,
    agents_affected: await followers(id, change.kind, change.id),
  })
  return view(profile)
}

/** Adds a host every agent using the credential reaches, or takes it out. */
export async function setProfileHost(id: string, host: string, on: boolean): Promise<CredentialProfile> {
  refuseDelegates("change a credential's hosts")
  const profile = await requireProfile(id)
  if (!(await credentialHosts.set(id, host, on))) {
    return view(profile)
  }
  await applied(id, null)
  const summary = on
    ? `Every agent using ${profile.name} reaches ${host}`
    : `Agents using ${profile.name} no longer reach ${host} through it`
  await auditProfile('system.profile_changed', profile, summary, {
    change: on ? 'access_host_added' : 'access_host_removed',
    host,
    agents_affected: (await profiles.agents(id)).length,
  })
  return view(profile)
}
