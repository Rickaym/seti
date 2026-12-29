import type { McpConnector, McpServerChange } from '@seti/shared'
import { LogIn } from 'lucide-react'
import { useState } from 'react'
import { apiPost, errorText } from '@/api'
import { CrudEditDialog, Field } from '@/components/crud/CrudForm'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { McpAuthDialog } from '@/panels/capabilities/McpAuthDialog'
import { AddressLine } from '@/panels/capabilities/RedirectNote'
import { refreshAccounts } from './integration-accounts'

export function ConnectGmail({
  connector,
  existing,
  onChange,
}: {
  existing: boolean
  connector: McpConnector
  onChange: () => void
}) {
  const [step, setStep] = useState<'closed' | 'client' | 'login'>('closed')
  const [id, setId] = useState('')
  const [secret, setSecret] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // The account may appear in a poll while OAuth is still in progress.
  if (existing && step === 'closed') {
    return null
  }
  const close = () => {
    setStep('closed')
    setSecret('')
    setError('')
  }
  const connect = async () => {
    setBusy(true)
    setError('')
    try {
      await apiPost<McpServerChange>('/mcp/servers', {
        name: 'gmail',
        transport: 'http',
        url: 'https://gmailmcp.googleapis.com/mcp/v1',
        headers: [],
        oauth: { client_id: id.trim(), client_secret: secret.trim(), callback_port: connector.oauth?.callback_port },
      })
      setSecret('')
      setStep('login')
      onChange()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button
        size="sm"
        onClick={() => {
          setStep('client')
        }}
      >
        Connect Gmail
      </Button>
      {step === 'client' && (
        <CrudEditDialog
          open
          title="Connect Gmail"
          onCancel={close}
          onSave={() => void connect()}
          canSave={id.trim() !== '' && secret.trim() !== ''}
          saving={busy}
          saveLabel="Continue to sign-in"
          savingLabel="Connecting..."
          saveIcon={LogIn}
        >
          <div className="col-span-full space-y-2 text-ui">
            <p>
              In Google Cloud, create a Web application OAuth client and add this redirect URI. Enable the Gmail MCP API
              for sign-in and the Gmail API for native tools, attachments and threaded replies.
            </p>
            <AddressLine name="Gmail" />
          </div>
          <Field label="Client ID" full>
            <Input
              aria-label="Client ID"
              autoComplete="off"
              value={id}
              onChange={(e) => {
                setId(e.target.value)
              }}
            />
          </Field>
          <Field label="Client secret" full>
            <Input
              aria-label="Client secret"
              autoComplete="off"
              type="password"
              value={secret}
              onChange={(e) => {
                setSecret(e.target.value)
              }}
            />
          </Field>
          <p className="col-span-full text-xs text-muted-foreground">
            New connections are shared by default. Review each agent's Access settings before connecting your mailbox.
          </p>
          {error !== '' && (
            <p role="alert" className="col-span-full text-destructive">
              {error}
            </p>
          )}
        </CrudEditDialog>
      )}
      {step === 'login' && (
        <McpAuthDialog
          serverName="gmail"
          onDone={refreshAccounts}
          onClose={() => {
            close()
            onChange()
            refreshAccounts()
          }}
        />
      )}
    </>
  )
}
