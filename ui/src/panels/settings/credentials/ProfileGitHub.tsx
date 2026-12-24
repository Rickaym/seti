import type { CredentialProfile } from '@seti/shared'
import { SettingsCard } from '../layout'
import { GitHubAppRow } from './GitHubAppRow'
import { AddOwner, TokenRow, type Changed } from './GitHubTokens'

/** How a profile signs its agents in to GitHub: tokens, the default and one per owner, and an App. */
export function ProfileGitHub({ profile, onChanged }: { profile: CredentialProfile; onChanged: Changed }) {
  const base = `/credentials/profiles/${profile.id}`
  return (
    <SettingsCard title="GitHub">
      <p className="border-b border-border p-3 text-muted-foreground">
        What the proxy puts on the GitHub requests of agents using this set, in place of your gh login. A request for an
        owner listed here uses its token, else the GitHub App where it is installed, else the default token.
      </p>
      <TokenRow
        base={base}
        label="Default"
        owner={null}
        updatedAt={profile.github.default.updated_at}
        onChanged={onChanged}
      />
      {profile.github.owners.map((token) => (
        <TokenRow
          key={token.owner}
          base={base}
          label={token.owner}
          owner={token.owner}
          updatedAt={token.updated_at}
          onChanged={onChanged}
        />
      ))}
      <AddOwner base={base} onChanged={onChanged} />
      <div className="border-t border-border">
        <GitHubAppRow profile={profile} onChanged={onChanged} />
      </div>
    </SettingsCard>
  )
}
