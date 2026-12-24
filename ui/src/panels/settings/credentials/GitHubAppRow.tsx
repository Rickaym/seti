import type { CredentialProfile, ProfileGitHubApp } from '@seti/shared'
import { CircleAlert, KeyRound, RefreshCw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiDelete, apiPost, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-context'
import { refreshSystem } from '@/hooks/useSystem'
import { toast } from '@/lib/toast'
import { SettingRow } from '../layout'
import { GitHubAppDialog } from './GitHubAppDialog'
import { appHint, appOwnersText, appState, appWho, removeAppMessage } from './github-app'

/** How often the row asks again while GitHub has not answered yet, and how many times at most. */
const CHECK_MS = 3000
const CHECK_TRIES = 20

/** Reloads the credential while its App is still being checked, so the name lands without a click. */
function useCheckingReload(checking: boolean, reload: () => void) {
  const [tries, setTries] = useState(0)
  const [was, setWas] = useState(checking)
  if (was !== checking) {
    setWas(checking)
    setTries(0)
  }
  useEffect(() => {
    if (!checking || tries >= CHECK_TRIES) {
      return undefined
    }
    const timer = setTimeout(() => {
      setTries((count) => count + 1)
      reload()
    }, CHECK_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [checking, tries, reload])
}

function AppDescription({ app }: { app: ProfileGitHubApp | null }) {
  const state = appState(app)
  if (app === null || state === 'none') {
    return <>Not set</>
  }
  const owners = appOwnersText(app)
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <Hint text={appHint(app)}>
        <span className="truncate font-mono">{appWho(app)}</span>
      </Hint>
      {state === 'checking' && <span role="status">Checking with GitHub</span>}
      {owners !== null && <span className="break-words">{owners}</span>}
      {app.error !== null && (
        <span role="alert" className="flex items-start gap-1 text-destructive">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span className="break-words">{app.error}</span>
        </span>
      )}
    </span>
  )
}

/** The credential's GitHub App: who it signs agents in as and where; set, test or remove it. */
export function GitHubAppRow({ profile, onChanged }: { profile: CredentialProfile; onChanged: () => void }) {
  const confirm = useConfirm()
  const app = profile.github.app
  const base = `/credentials/profiles/${profile.id}/github-app`
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  useCheckingReload(appState(app) === 'checking', onChanged)

  const test = async () => {
    setBusy(true)
    try {
      const tested = (await apiPost<CredentialProfile>(`${base}/test`)).github.app
      if (tested !== null && tested.error !== null) {
        toast.error(`GitHub App test failed: ${tested.error}`)
      } else {
        toast.success(tested === null ? 'GitHub App signed in' : `Signed in as ${appWho(tested)}`)
      }
      onChanged()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    const message = removeAppMessage(profile)
    if (!(await confirm({ title: 'Remove GitHub App', message, confirmLabel: 'Remove', variant: 'destructive' }))) {
      return
    }
    setBusy(true)
    try {
      await apiDelete(base)
      refreshSystem()
      toast.success('GitHub App removed')
      onChanged()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingRow label="GitHub App" stack description={<AppDescription app={app} />}>
      <div className="flex flex-wrap items-center gap-2">
        {app !== null && (
          <Hint text="Sign in as the App again and show what GitHub says">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void test()}>
              <RefreshCw />
              Test
            </Button>
          </Hint>
        )}
        <Button
          type="button"
          variant={app === null ? 'default' : 'outline'}
          size="sm"
          disabled={busy}
          onClick={() => {
            setEditing(true)
          }}
        >
          <KeyRound />
          {app === null ? 'Set' : 'Replace'}
        </Button>
        {app !== null && (
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void remove()}>
            <Trash2 />
            Remove
          </Button>
        )}
      </div>
      {editing && (
        <GitHubAppDialog
          profile={profile}
          open
          onClose={() => {
            setEditing(false)
          }}
          onSaved={onChanged}
        />
      )}
    </SettingRow>
  )
}
