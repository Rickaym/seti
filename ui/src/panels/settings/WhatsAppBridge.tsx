import { useEffect, useMemo, useState } from 'react'
import { renderSVG } from 'uqr'
import { apiPost, errorText } from '@/api'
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
            Check connection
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
      <span className="min-w-0 wrap-anywhere text-ui">{name}</span>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setOpen(true)
        }}
      >
        Link or reconnect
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
