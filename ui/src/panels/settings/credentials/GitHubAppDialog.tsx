import { githubAppInput, type CredentialProfile } from '@seti/shared'
import { FileCheck, FileKey, KeyRound, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { apiPut, errorText } from '@/api'
import { CrudEditDialog, Field } from '@/components/crud/CrudForm'
import { PlainTextarea } from '@/components/find/FindableTextarea'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { refreshSystem } from '@/hooks/useSystem'
import { toast } from '@/lib/toast'
import { appWho, KEY_FILE_MAX } from './github-app'

/** Reads a picked key file; null after a toast when it is too large to be one. */
async function keyFileText(file: File): Promise<string | null> {
  if (file.size > KEY_FILE_MAX) {
    toast.error(`${file.name} is too large for a GitHub App key file`)
    return null
  }
  return file.text()
}

function KeyFilePick({ onPicked }: { onPicked: (text: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept=".pem,application/x-pem-file"
        aria-label="GitHub App key file"
        onChange={(event) => {
          const field = event.currentTarget
          const [file] = field.files ?? []
          field.value = ''
          if (file !== undefined) {
            void keyFileText(file).then((text) => {
              if (text !== null) {
                onPicked(text)
              }
            })
          }
        }}
      />
      <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
        <FileKey />
        Key file
      </Button>
    </>
  )
}

/** Fields password managers and phone keyboards leave alone. */
const NO_ASSIST = {
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'off',
  spellCheck: false,
  'data-1p-ignore': true,
  'data-lpignore': 'true',
  'data-bwignore': true,
  'data-form-type': 'other',
} as const

/** Takes the key once, pasted or picked, then shows only that it is loaded, never the key itself. */
function KeyEntry({ value, onChange }: { value: string; onChange: (key: string) => void }) {
  if (value === '') {
    return (
      <>
        <PlainTextarea
          aria-label="Private key"
          {...NO_ASSIST}
          className="min-h-20 font-mono"
          rows={3}
          placeholder="Paste the .pem file, or pick it"
          value=""
          onChange={(event) => {
            onChange(event.target.value)
          }}
        />
        <div>
          <KeyFilePick onPicked={onChange} />
        </div>
      </>
    )
  }
  const lines = value.trim().split('\n').length
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span role="status" className="flex items-center gap-1 text-sm">
        <FileCheck className="size-3.5" />
        Key loaded, {lines} {lines === 1 ? 'line' : 'lines'}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          onChange('')
        }}
      >
        <X />
        Clear
      </Button>
    </div>
  )
}

/** Sets or replaces a credential's GitHub App; the key is sent once and never kept or shown. */
export function GitHubAppDialog({
  profile,
  open,
  onClose,
  onSaved,
}: {
  profile: CredentialProfile
  open: boolean
  onClose: () => void
  onSaved: () => void
}) {
  const app = profile.github.app
  const [clientId, setClientId] = useState(app?.client_id ?? '')
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  const close = () => {
    setKey('')
    onClose()
  }
  const save = async () => {
    const input = githubAppInput.safeParse({ client_id: clientId, private_key: key })
    if (!input.success) {
      toast.error(input.error.issues[0]?.message ?? 'Check the client id and key')
      return
    }
    setSaving(true)
    setKey('')
    try {
      const saved = await apiPut<CredentialProfile>(`/credentials/profiles/${profile.id}/github-app`, input.data)
      refreshSystem()
      const now = saved.github.app
      toast.success(now === null ? 'GitHub App saved' : `GitHub App saved: ${appWho(now)}`)
      onSaved()
      onClose()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setSaving(false)
    }
  }
  return (
    <CrudEditDialog
      open={open}
      title={app === null ? 'Set GitHub App' : 'Replace GitHub App'}
      onCancel={close}
      onSave={() => void save()}
      saving={saving}
      canSave={clientId.trim() !== '' && key.trim() !== ''}
      saveLabel="Save"
      savingLabel="Checking..."
      saveIcon={KeyRound}
    >
      <Field label="Client id" full>
        <Input
          aria-label="Client id"
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
          placeholder="Iv23li..."
          value={clientId}
          onChange={(event) => {
            setClientId(event.target.value)
          }}
        />
      </Field>
      <Field label="Private key" full>
        <KeyEntry value={key} onChange={setKey} />
      </Field>
      <p className="col-span-full text-xs text-muted-foreground">
        Seti signs in as the App before it saves, then keeps the key sealed and never shows it again. Agents using{' '}
        {profile.name} restart at their next turn.
      </p>
    </CrudEditDialog>
  )
}
