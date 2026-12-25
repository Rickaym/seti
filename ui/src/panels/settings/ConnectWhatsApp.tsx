import { provesProgram } from '@seti/shared'
import { Link2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiGet, apiPost, errorText } from '@/api'
import { CrudEditDialog, Field } from '@/components/crud/CrudForm'
import { FindableTextarea } from '@/components/find/FindableTextarea'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface Client {
  command: string
  args: string[]
}
function Setup({ close, done }: { close: () => void; done: () => void }) {
  const [client, setClient] = useState<Client | null>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [command, setCommand] = useState('')
  const [args, setArgs] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    apiGet<{ client: Client | null }>('/whatsapp/installed-client', abort.signal).then(
      (result) => {
        setClient(result.client)
      },
      (e: unknown) => {
        if (!abort.signal.aborted) {
          setError(errorText(e))
        }
      },
    )
    return () => {
      abort.abort()
    }
  }, [])
  const selected = client ?? { command: command.trim(), args: args.split('\n').filter(Boolean) }
  const add = async () => {
    if (!provesProgram({ kind: 'host_program', words: ['whatsapp'] }, [selected.command, ...selected.args].join(' '))) {
      setError('The command or a path must identify WhatsApp.')
      return
    }
    setBusy(true)
    try {
      await apiPost('/mcp/servers', {
        name: 'whatsapp',
        transport: 'stdio',
        command: selected.command,
        args: selected.args,
        env: [],
      })
      done()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <CrudEditDialog
      open
      title="Connect WhatsApp"
      onCancel={close}
      onSave={() => void add()}
      canSave={client !== undefined && selected.command !== ''}
      saving={busy}
      saveLabel="Use this bridge"
      savingLabel="Adding..."
      saveIcon={Link2}
    >
      {client === undefined && error === '' && <p role="status">Looking for your local bridge...</p>}
      {client && (
        <div className="col-span-full space-y-2 text-ui">
          <p>Found your local WhatsApp installation. Seti can reuse your linked phone.</p>
          <code className="block wrap-anywhere text-meta">{[client.command, ...client.args].join(' ')}</code>
        </div>
      )}
      {client === null && (
        <>
          <p className="col-span-full text-ui">
            The standard installation was not found. Enter the launcher for a trusted WhatsApp bridge already running on
            this host. Keep the token out of this form.
          </p>
          <Field label="Command" full>
            <Input
              aria-label="Command"
              value={command}
              onChange={(e) => {
                setCommand(e.target.value)
              }}
            />
          </Field>
          <Field label="Arguments, one per line" full>
            <FindableTextarea
              aria-label="Arguments"
              value={args}
              onChange={(e) => {
                setArgs(e.target.value)
              }}
            />
          </Field>
        </>
      )}
      <p className="col-span-full text-meta text-muted-foreground">
        New connections are shared by default. After adding the bridge, approve Host here and check the phone link.
      </p>
      {error !== '' && (
        <p role="alert" className="col-span-full text-destructive">
          {error}
        </p>
      )}
    </CrudEditDialog>
  )
}

export function ConnectWhatsApp({ onChange }: { onChange: () => void }) {
  const [open, setOpen] = useState(false)
  const close = () => {
    setOpen(false)
  }
  return (
    <>
      <Button
        size="sm"
        onClick={() => {
          setOpen(true)
        }}
      >
        Connect WhatsApp
      </Button>
      {open && (
        <Setup
          close={close}
          done={() => {
            close()
            onChange()
          }}
        />
      )}
    </>
  )
}
