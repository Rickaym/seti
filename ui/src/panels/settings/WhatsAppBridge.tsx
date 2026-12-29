import { useEffect, useMemo, useState, useRef } from 'react'
import { renderSVG } from 'uqr'
import { apiPost, errorText } from '@/api'
import { Details } from '@/components/motion/Details'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useNow } from '@/hooks/useNow'
import { withStepUp } from '@/lib/passkeys'

interface Connection {
  connected: boolean
  paired: boolean
  outdated: boolean
  pairing: { code: string; expires: number } | null
}

function PhoneCode({ pairing }: { pairing: NonNullable<Connection['pairing']> }) {
  const now = useNow(true)
  const image = useMemo(
    () => `data:image/svg+xml;utf8,${encodeURIComponent(renderSVG(pairing.code, { border: 4, pixelSize: 8 }))}`,
    [pairing.code],
  )
  const remaining = Math.ceil((pairing.expires - now) / 1000)
  if (remaining <= 0) {
    return <p role="status">Code expired. Waiting for the bridge to refresh it.</p>
  }
  return (
    <div className="space-y-3">
      <p>
        On your phone, open WhatsApp, choose Linked devices, then Link a device. Only scan this code for your own
        bridge.
      </p>
      <img src={image} alt="WhatsApp pairing code" className="mx-auto size-64 max-w-full rounded-lg" />
      <p className="text-center text-meta text-muted-foreground">Expires in {remaining}s</p>
    </div>
  )
}

function Health({ status }: { status: Connection }) {
  if (status.connected) {
    return <p role="status">Connected to WhatsApp.</p>
  }
  if (status.outdated) {
    return <p role="alert">Update the bridge before trying to link this device again.</p>
  }
  if (status.pairing !== null) {
    return <PhoneCode pairing={status.pairing} />
  }
  return (
    <p role="status">
      {status.paired
        ? 'Linked device is offline. Reconnect to retry the saved session.'
        : 'This bridge has no linked device. Request a code to pair it.'}
    </p>
  )
}

/** Poll only while open. Background checks never trigger a passkey prompt. */
function useBridge(name: string) {
  const [status, setStatus] = useState<Connection | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const path = `/whatsapp/${encodeURIComponent(name)}`
  useEffect(() => {
    if (!status || status.connected || status.outdated) {
      return undefined
    }
    let closed = false
    const timer = window.setTimeout(() => {
      apiPost<Connection>(`${path}/connection`).then(
        (next) => {
          if (!closed) {
            setStatus(next)
          }
        },
        (e: unknown) => {
          if (!closed) {
            setStatus(null)
            setError(errorText(e))
          }
        },
      )
    }, 3500)
    return () => {
      closed = true
      window.clearTimeout(timer)
    }
  }, [path, status])

  const check = async (reconnect: boolean) => {
    setBusy(true)
    setError('')
    setStatus(null)
    try {
      const next = await withStepUp(async () => apiPost<Connection>(path + (reconnect ? '/reconnect' : '/connection')))
      setStatus(next)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return { status, error, busy, check }
}

function ConnectionDialog({ name, close }: { name: string; close: () => void }) {
  const { status, error, busy, check } = useBridge(name)
  const requested = useRef(false)
  useEffect(() => {
    if (!requested.current) {
      requested.current = true
      void check(false)
    }
  }, [check])
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          close()
        }
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>WhatsApp bridge</DialogTitle>
        </DialogHeader>
        <p className="wrap-anywhere font-mono text-meta text-muted-foreground">{name}</p>
        <div className="text-ui">
          {status === null && error === '' && !busy && (
            <p>Check your local bridge. If it is pairing, a private, short-lived code will appear here.</p>
          )}
          {busy && <p role="status">Checking bridge...</p>}
          {error !== '' && (
            <p role="alert" className="wrap-anywhere text-destructive">
              {error}
            </p>
          )}
          {status !== null && <Health status={status} />}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void check(false)}>
            Check again
          </Button>
          {status !== null && !status.connected && !status.outdated && status.pairing === null && (
            <Button size="sm" disabled={busy} onClick={() => void check(true)}>
              {status.paired ? 'Reconnect' : 'Request QR code'}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function WhatsAppBridge({ name }: { name: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
      <span className="min-w-0 wrap-anywhere text-ui">{name === 'whatsapp' ? 'WhatsApp bridge' : name}</span>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setOpen(true)
        }}
      >
        Check phone link
      </Button>
      {open && (
        <ConnectionDialog
          name={name}
          close={() => {
            setOpen(false)
          }}
        />
      )}
    </div>
  )
}

export function WhatsAppSetup() {
  return (
    <Details className="mt-1 wrap-anywhere">
      <summary className="min-h-11 cursor-pointer py-3 font-medium text-primary">Bridge setup</summary>
      <p>
        The standard local WhatsApp installation uses its existing link and private token. Try Check phone link first.
      </p>
      <ol className="list-decimal space-y-3 pl-5 text-muted-foreground">
        <li>
          Start the{' '}
          <a
            className="text-primary underline underline-offset-2"
            href="https://github.com/verygoodplugins/whatsapp-mcp"
            target="_blank"
            rel="noreferrer"
          >
            unofficial WhatsApp bridge
          </a>{' '}
          on the Seti host. Verify its local port and require bearer authentication.
        </li>
        <li>
          If missing, add the trusted stdio MCP command with <code>whatsapp</code> in its command or arguments. User
          servers are shared by default. Use Connection details to turn off default access. Review grants in each
          agent's Access settings before adding credentials.
        </li>
        <li>
          For custom installations only, privately edit the user config (usually <code>~/.claude.json</code>). Only
          proceed if you trust everyone with access to this file, including unsandboxed agents. Under{' '}
          <code>mcpServers</code>, find this server and set two strings in its <code>env</code> object.
          <dl className="mt-2 space-y-2 rounded-md border border-border p-3">
            <div>
              <dt className="font-mono text-foreground">WHATSAPP_API_URL</dt>
              <dd>
                Use <code>http://127.0.0.1:8080/api</code> with your verified loopback port.
              </dd>
            </div>
            <div>
              <dt className="font-mono text-foreground">WHATSAPP_BRIDGE_TOKEN</dt>
              <dd>
                Use the bridge token alone, without the Bearer prefix. Check the bridge's private
                <code> .bridge-token</code> file if it generated one. Keep it out of chat and CLI arguments.
              </dd>
            </div>
          </dl>
        </li>
        <li>
          Confirm Host again if the configuration changed. Choose Check phone link. Once connected, grant access only to
          the agents you choose.
        </li>
      </ol>
    </Details>
  )
}
