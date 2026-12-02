import type { ChannelInfo, WebhookChannelInfo, WebhookThreads } from '@seti/shared'
import { useState } from 'react'
import { apiPut, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/lib/toast'
import { SettingRow } from '../layout'

const MESSAGE_EVENTS = 'message.channels, message.groups, message.im and message.mpim'

/** How each service's switches read; Slack's unless the webhook carries WhatsApp. */
const WORDS = {
  slack: {
    summary:
      'Replies in Slack threads an agent posted in reach that agent; DM replies also hands it the next messages in a ' +
      'direct message it wrote in, for 24 hours.',
    replies: {
      label: 'Threads',
      name: 'thread replies',
      hint: 'Replies in threads agents posted in reach those agents',
    },
    dms: {
      label: 'DMs',
      name: 'DM replies',
      hint: 'After an agent writes in a direct message, the next messages there reach it for 24 hours',
    },
  },
  whatsapp: {
    summary:
      'After an agent writes in a WhatsApp chat, the next messages there also reach that agent for 24 hours, even ' +
      'ones your filter keeps out of the inbox; in a group, only replies that quote your messages.',
    replies: {
      label: 'Groups',
      name: 'group replies',
      hint: 'In a group an agent wrote in, replies quoting your messages reach it for 24 hours',
    },
    dms: {
      label: 'Chats',
      name: 'chat replies',
      hint: 'After an agent writes in a direct chat, the next messages there reach it for 24 hours',
    },
  },
}

const wordsOf = (threads: WebhookThreads) => (threads.service === 'whatsapp' ? WORDS.whatsapp : WORDS.slack)

function Summary({ threads }: { threads: WebhookThreads }) {
  return (
    <>
      {wordsOf(threads).summary}
      {threads.service === 'slack' && (threads.replies || threads.dms) && threads.message_seen_at === null && (
        <span className="mt-1 block text-muted-foreground" data-testid="no-message-events">
          No message events yet: subscribe to {MESSAGE_EVENTS} in your Slack app.
        </span>
      )}
    </>
  )
}

/** A webhook's reply switches: Slack threads and DMs, or WhatsApp groups and chats; the user's. */
export function ThreadsRow({ info, onChange }: { info: WebhookChannelInfo; onChange: (next: ChannelInfo) => void }) {
  const [busy, setBusy] = useState(false)
  const { threads } = info
  if (threads === null) {
    return null
  }
  const set = async (change: { replies?: boolean; dms?: boolean }) => {
    setBusy(true)
    try {
      onChange(await apiPut<WebhookChannelInfo>(`/channels/${info.id}/threads`, change))
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const words = wordsOf(threads)
  return (
    <SettingRow label="Replies" stack description={<Summary threads={threads} />}>
      <Hint text={words.replies.hint}>
        <span className="flex min-h-11 items-center gap-2 text-xs">
          <Switch
            aria-label={`${info.name} ${words.replies.name}`}
            checked={threads.replies}
            disabled={busy}
            onCheckedChange={(replies) => void set({ replies })}
          />
          {words.replies.label}
        </span>
      </Hint>
      <Hint text={words.dms.hint}>
        <span className="flex min-h-11 items-center gap-2 text-xs">
          <Switch
            aria-label={`${info.name} ${words.dms.name}`}
            checked={threads.dms}
            disabled={busy}
            onCheckedChange={(dms) => void set({ dms })}
          />
          {words.dms.label}
        </span>
      </Hint>
    </SettingRow>
  )
}
