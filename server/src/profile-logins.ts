import { DEFAULT_PROFILE_ID, type ProfileLogins } from '@seti/shared'
import { audit } from './audit.js'
import { userOnly } from './claude-logins.js'
import { loginNames } from './codex-logins.js'
import { HttpError } from './http.js'
import { loginRows } from './store/claude-logins.js'
import { profiles } from './store/credentials.js'
import { assignedLogin, bindLogin } from './store/profile-logins.js'

export async function profileLogins(profile: string): Promise<ProfileLogins> {
  userOnly('manage credential logins')
  if ((await profiles.get(profile)) === undefined) {
    throw new HttpError(404, 'Unknown credential')
  }
  const [claude, codex, rows, logins] = await Promise.all([
    assignedLogin(profile, 'claude'),
    assignedLogin(profile, 'codex'),
    loginRows.list(),
    loginNames(),
  ])
  return { claude, codex, choices: { claude: rows.map(({ id, name }) => ({ id, name })), codex: logins } }
}

export async function setProfileLogin(
  profile: string,
  { runtime, id }: { runtime: 'codex' | 'claude'; id: string | null },
) {
  const before = await profileLogins(profile)
  if (profile === DEFAULT_PROFILE_ID && runtime === 'codex') {
    throw new HttpError(409, 'Select the Default login in Codex settings.')
  }
  if (id !== null && !before.choices[runtime].some((item) => item.id === id)) {
    throw new HttpError(404, 'Unknown login')
  }
  if (before[runtime] !== id) {
    await bindLogin(profile, runtime, id)
    await audit.record({
      actor: 'user',
      kind: 'system.profile_changed',
      subject_type: 'credential_profile',
      subject_id: profile,
      summary: `${id === null ? 'Cleared' : 'Assigned'} a ${runtime} login for this credential`,
      detail: { runtime },
    })
  }
  return profileLogins(profile)
}
