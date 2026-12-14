import type { ChannelInfo, ChannelSecret, PollerChannelInfo, ReminderChannelInfo } from '@seti/shared'
import { AlarmClock, CalendarClock, Plus, Radar, RadioTower, Webhook } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactElement } from 'react'
import { apiGet, errorText } from '@/api'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { navigate } from '@/lib/route'
import { PublicAddressRow } from './PublicAddressRow'
import { MailRepliesRow } from './channels/MailRepliesRow'
import { NewWebhookDialog } from './channels/NewWebhookDialog'
import { PollerCard } from './channels/PollerCard'
import { PollerEditor } from './channels/PollerEditor'
import { ReminderCard } from './channels/ReminderCard'
import { ReminderEditor } from './channels/ReminderEditor'
import { SchedulePanel } from './channels/SchedulePanel'
import { SecretDialog } from './channels/SecretDialog'
import { WebhookCard } from './channels/WebhookCard'
import { SettingsBody, SettingsCard, SettingsHeader } from './layout'

const SOURCES = [
  {
    id: 'webhook',
    label: 'Webhook',
    icon: Webhook,
    description: 'A sender posts events to a signed URL, such as GitHub, Sentry or a monitor.',
  },
  {
    id: 'poller',
    label: 'Poller',
    icon: Radar,
    description: 'Seti runs a small script on a schedule for services without webhooks, such as feeds and APIs.',
  },
  {
    id: 'reminder',
    label: 'Reminder',
    icon: AlarmClock,
    description: 'Seti runs a script on an interval and hands its message to the subscribers, such as a nudge.',
  },
] as const

type Source = (typeof SOURCES)[number]['id']

function NewChannel({ onPick }: { onPick: (source: Source) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm">
          <Plus />
          New
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-1 text-xs">
        <ul aria-label="Channel sources">
          {SOURCES.map(({ id, label, icon: Icon, description }) => (
            <li key={id}>
              <button
                type="button"
                className="flex w-full items-start gap-2 rounded-md px-2 py-2 text-left hover:bg-muted"
                onClick={() => {
                  setOpen(false)
                  onPick(id)
                }}
              >
                <Icon className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  <span className="block font-medium">{label}</span>
                  <span className="block text-muted-foreground">{description}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

const SCHEDULE = 'schedule'

/** The card a link from the schedule points at. */
const cardId = (channelId: string) => `channel-${channelId}`

/** Brings the card a link names into view once the channels are there. */
function useCardInView(loaded: boolean, detail: string | null): void {
  useEffect(() => {
    if (!loaded || detail === null || detail === SCHEDULE) {
      return
    }
    const frame = requestAnimationFrame(() => {
      document.getElementById(cardId(detail))?.scrollIntoView({ block: 'start' })
    })
    return () => {
      cancelAnimationFrame(frame)
    }
  }, [loaded, detail])
}

/** The channels as cards, and what they run next as a schedule, each under its own tab. */
function ChannelViews({
  channels,
  error,
  detail,
  card,
}: {
  channels: ChannelInfo[] | null
  error: string
  detail: string | null
  card: (info: ChannelInfo) => ReactElement
}) {
  if (channels === null) {
    return (
      <p className={error === '' ? 'text-sm text-muted-foreground' : 'text-sm text-destructive'}>
        {error === '' ? 'Loading...' : error}
      </p>
    )
  }
  if (channels.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No channels yet. Create a webhook and point a sender at its URL, a poller for a feed or API, or a reminder.
      </p>
    )
  }
  return (
    <Tabs
      value={detail === SCHEDULE ? SCHEDULE : 'channels'}
      onValueChange={(value) => {
        navigate('settings', value === SCHEDULE ? `channels/${SCHEDULE}` : 'channels')
      }}
      className="gap-4"
    >
      <div className="border-b border-border">
        <TabsList variant="line" aria-label="Channels views" className="h-8">
          <TabsTrigger value="channels" className="flex-none px-2.5">
            <RadioTower />
            Channels
          </TabsTrigger>
          <TabsTrigger value={SCHEDULE} className="flex-none px-2.5">
            <CalendarClock />
            Schedule
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="channels" className="space-y-4">
        {channels.map(card)}
      </TabsContent>
      <TabsContent value={SCHEDULE}>
        <SchedulePanel
          channels={channels}
          onOpen={(id) => {
            navigate('settings', `channels/${id}`)
          }}
        />
      </TabsContent>
    </Tabs>
  )
}

/** Channels: webhooks, pollers and reminders, whose events go to their subscribers. */
export function ChannelsPage({ detail }: { detail: string | null }) {
  const [channels, setChannels] = useState<ChannelInfo[] | null>(null)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState<Source | null>(null)
  const [editing, setEditing] = useState<PollerChannelInfo | null>(null)
  const [editingReminder, setEditingReminder] = useState<ReminderChannelInfo | null>(null)
  const [secret, setSecret] = useState<ChannelSecret | null>(null)
  const load = useCallback(() => {
    apiGet<ChannelInfo[]>('/channels').then(setChannels, (e: unknown) => {
      setError(errorText(e))
    })
  }, [])
  useEffect(load, [load])
  useCardInView(channels !== null, detail)
  const replace = (next: ChannelInfo) => {
    setChannels((prev) => prev?.map((info) => (info.id === next.id ? next : info)) ?? null)
  }
  const removed = (id: string) => {
    setChannels((prev) => prev?.filter((info) => info.id !== id) ?? null)
  }
  const created = (next: ChannelSecret) => {
    setCreating(null)
    setChannels((prev) => [...(prev ?? []), next.channel])
    setSecret(next)
  }
  const pollerSaved = (next: ChannelInfo) => {
    if (editing === null) {
      setChannels((prev) => [...(prev ?? []), next])
    } else {
      replace(next)
    }
    setCreating(null)
    setEditing(null)
  }
  const reminderSaved = (next: ChannelInfo) => {
    if (editingReminder === null) {
      setChannels((prev) => [...(prev ?? []), next])
    } else {
      replace(next)
    }
    setCreating(null)
    setEditingReminder(null)
  }
  const repliesOn = (channels ?? []).some(
    (info) => info.source === 'webhook' && info.threads?.service === 'slack' && info.threads.replies,
  )
  const card = (info: ChannelInfo) => {
    if (info.source === 'poller') {
      return (
        <PollerCard
          key={info.id}
          id={cardId(info.id)}
          info={info}
          onChange={replace}
          onRemoved={removed}
          onEdit={() => {
            setEditing(info)
          }}
          repliesOn={repliesOn}
        />
      )
    }
    if (info.source === 'reminder') {
      return (
        <ReminderCard
          key={info.id}
          id={cardId(info.id)}
          info={info}
          onChange={replace}
          onRemoved={removed}
          onEdit={() => {
            setEditingReminder(info)
          }}
        />
      )
    }
    return <WebhookCard key={info.id} info={info} onChange={replace} onRemoved={removed} onSecret={setSecret} />
  }
  return (
    <SettingsBody
      narrow
      header={
        <SettingsHeader
          title="Channels"
          description="Webhooks senders post to, pollers for services without them, and reminders Seti runs on an interval; the EA and agents subscribe."
          actions={<NewChannel onPick={setCreating} />}
        />
      }
    >
      <ChannelViews channels={channels} error={error} detail={detail} card={card} />
      <div className="mt-4">
        <SettingsCard title="Webhook address">
          <PublicAddressRow surface="hooks" onSaved={load} />
        </SettingsCard>
      </div>
      <div className="mt-4">
        <SettingsCard title="Mail replies">
          <MailRepliesRow />
        </SettingsCard>
      </div>
      <NewWebhookDialog
        open={creating === 'webhook'}
        onClose={() => {
          setCreating(null)
        }}
        onCreated={created}
      />
      {(creating === 'poller' || editing !== null) && (
        <PollerEditor
          key={editing?.id ?? 'new'}
          open
          editing={editing}
          onClose={() => {
            setCreating(null)
            setEditing(null)
          }}
          onSaved={pollerSaved}
        />
      )}
      {(creating === 'reminder' || editingReminder !== null) && (
        <ReminderEditor
          key={editingReminder?.id ?? 'new'}
          editing={editingReminder}
          onClose={() => {
            setCreating(null)
            setEditingReminder(null)
          }}
          onSaved={reminderSaved}
        />
      )}
      <SecretDialog
        created={secret}
        onClose={() => {
          setSecret(null)
        }}
        onPasted={(next) => {
          replace(next.channel)
          setSecret(next)
        }}
      />
    </SettingsBody>
  )
}
