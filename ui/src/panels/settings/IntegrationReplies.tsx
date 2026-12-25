import type { ChannelInfo, IntegrationStatus, MailReplies, WebhookChannelInfo, WebhookThreads } from '@seti/shared'
import { ChevronDown } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiGet, apiPut, errorText } from '@/api'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/lib/toast'

type Provider = IntegrationStatus['provider']
interface Props {
  provider: Provider
  label?: string
  following?: number
  onChange: () => void
}
const labels = { gmail: 'Gmail', slack: 'Slack', whatsapp: 'WhatsApp' }
const mailPath = '/channels/mail-replies'

interface Hook {
  id: string
  name: string
  threads: WebhookThreads
  unavailable: string | null
}
type Controls = { mail: MailReplies } | { hooks: Hook[] }

async function load(provider: Provider): Promise<Controls> {
  if (provider === 'gmail') {
    return { mail: await apiGet<MailReplies>(mailPath) }
  }
  const channels = await apiGet<ChannelInfo[]>('/channels')
  return {
    hooks: channels.flatMap((channel) =>
      channel.source === 'webhook' && channel.threads?.service === provider
        ? [{ id: channel.id, name: channel.name, threads: channel.threads, unavailable: channel.unavailable }]
        : [],
    ),
  }
}

function MailControl({ mail, busy, save }: { mail: MailReplies; busy: boolean; save: (on: boolean) => void }) {
  return (
    <div className="flex items-start gap-4">
      <div className="min-w-0 flex-1">
        <p>
          Read followed Gmail threads every few minutes and send new replies to the agents following them. This lets
          Seti confirm Google&apos;s prompt to read external mail.
        </p>
        {mail.on && !mail.signed_in && <p className="mt-1">Sign in to the Gmail server to start reading replies.</p>}
        {mail.on && mail.signed_in && mail.stale && <p className="mt-1">Gmail checks are overdue.</p>}
        {mail.on && mail.signed_in && mail.error !== null && (
          <p className="mt-1 wrap-anywhere text-destructive">{mail.error}</p>
        )}
      </div>
      <Switch aria-label="Gmail replies" checked={mail.on} disabled={busy} onCheckedChange={save} />
    </div>
  )
}

type Update = { dms: boolean } | { replies: false } | { replies: true; dms: boolean }

function WebhookControl({ hook, busy, save }: { hook: Hook; busy: boolean; save: (change: Update) => void }) {
  const { name, threads, unavailable } = hook
  const slack = threads.service === 'slack'
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <div className="min-w-0 flex-1 basis-32 wrap-anywhere font-medium text-foreground">
        {name}
        {unavailable !== null && <p className="text-xs font-normal text-muted-foreground">{unavailable}</p>}
      </div>
      <div className="flex items-center gap-4">
        <span className="flex min-h-11 items-center gap-2">
          <Switch
            aria-label={`${name} ${slack ? 'thread' : 'group'} replies`}
            disabled={busy}
            checked={threads.replies}
            onCheckedChange={(replies) => {
              save(replies ? { replies, dms: threads.dms } : { replies })
            }}
          />
          {slack ? 'Threads' : 'Groups'}
        </span>
        <span className="flex min-h-11 items-center gap-2">
          <Switch
            aria-label={`${name} ${slack ? 'DM' : 'chat'} replies`}
            disabled={busy}
            checked={threads.dms}
            onCheckedChange={(dms) => {
              save({ dms })
            }}
          />
          {slack ? 'DMs' : 'Chats'}
        </span>
      </div>
    </div>
  )
}

function ReplyControls({ provider, onChange }: Props) {
  const [controls, setControls] = useState<Controls>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    load(provider).then(
      (value) => {
        if (current) {
          setControls(value)
        }
      },
      (e: unknown) => {
        if (current) {
          setError(errorText(e))
        }
      },
    )
    return () => {
      current = false
    }
  }, [provider, attempt])

  const save = async (write: () => Promise<Controls>) => {
    setBusy(true)
    try {
      setControls(await write())
      onChange()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  if (error !== '') {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2">
        {error}
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setError('')
            setAttempt(attempt + 1)
          }}
        >
          Retry
        </Button>
      </div>
    )
  }
  if (!controls) {
    return <p role="status">Loading reply settings...</p>
  }
  if ('mail' in controls) {
    return (
      <MailControl
        mail={controls.mail}
        busy={busy}
        save={(on) => void save(async () => ({ mail: await apiPut<MailReplies>(mailPath, { on }) }))}
      />
    )
  }
  const { hooks } = controls
  if (hooks.length === 0) {
    return (
      <p>
        {provider === 'slack'
          ? 'Connect a Slack events webhook to receive thread and DM replies.'
          : 'Connect a WhatsApp bridge webhook to receive group and chat replies.'}
      </p>
    )
  }
  const update = async (id: string, change: Update) => {
    const next = await apiPut<WebhookChannelInfo>(`/channels/${id}/threads`, change)
    return {
      hooks: hooks.map((hook) =>
        hook.id === id && next.threads?.service === provider ? { ...hook, threads: next.threads } : hook,
      ),
    }
  }
  return (
    <>
      <p>
        {provider === 'slack'
          ? 'Deliver followed thread replies to agents. DMs include new messages for 24 hours after an agent writes.'
          : 'Deliver group replies and direct chats to following agents, even when inbox filters hide them. Kept chats include all messages.'}
      </p>
      {hooks.map((hook) => (
        <WebhookControl
          key={hook.id}
          hook={hook}
          busy={busy}
          save={(change) => void save(async () => update(hook.id, change))}
        />
      ))}
    </>
  )
}

/** Load channel controls only on expansion. A delivery switch never edits an agent's follows. */
export function IntegrationReplies({ provider, label, following, onChange }: Props) {
  return (
    <Collapsible className="w-full">
      <div className="flex w-full items-center justify-between gap-2">
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`Manage ${labels[provider]} replies`}
            className="group -ml-2"
          >
            {label} <ChevronDown className="group-data-[state=open]:rotate-180" />
          </Button>
        </CollapsibleTrigger>
        {following !== undefined && (
          <span className="text-xs text-muted-foreground">
            {following} active {following === 1 ? 'follow' : 'follows'}
          </span>
        )}
      </div>
      <CollapsibleContent className="pt-1 text-xs leading-relaxed text-muted-foreground">
        <ReplyControls key={provider} provider={provider} onChange={onChange} />
      </CollapsibleContent>
    </Collapsible>
  )
}
