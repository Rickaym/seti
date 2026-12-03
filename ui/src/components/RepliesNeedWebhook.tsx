import { MessageSquareReply } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { navigate } from '@/lib/route'

/** The way in a follow lacks: a Slack webhook, or the WhatsApp webhook's Chats or Groups switch. */
export type ReplyWay = 'slack' | 'chats' | 'groups'

const SAYS: Record<ReplyWay, { label: string; why: string }> = {
  slack: {
    label: 'Replies need a Slack webhook',
    why:
      'A reply in a Slack thread reaches the agent that posted only through a Slack webhook with Threads on; ' +
      'a poller does not read replies. Open Channels to add one; steps: "Slack thread replies" in docs/setup.md.',
  },
  chats: {
    label: 'Replies need Chats on',
    why:
      'A message in this chat reaches the agent only while Chats is on for the WhatsApp webhook; ' +
      'it is off, so messages here go to the webhook filter only. Open Channels to turn it on.',
  },
  groups: {
    label: 'Replies need Groups on',
    why:
      'A reply quoting you in this group reaches the agent only while Groups is on for the WhatsApp webhook; ' +
      'it is off, so messages here go to the webhook filter only. Open Channels to turn it on.',
  },
}

/** Says, quietly, that a followed thread has no way for its replies in (THR-8, THR-10). */
export function RepliesNeedWebhook({ way = 'slack' }: { way?: ReplyWay }) {
  const { label, why } = SAYS[way]
  return (
    <Hint text={why}>
      <button
        type="button"
        className="flex min-h-11 w-fit items-center gap-1.5 text-left text-xs text-muted-foreground hover:text-foreground"
        data-testid="replies-need-webhook"
        onClick={() => {
          navigate('settings', 'channels')
        }}
      >
        <MessageSquareReply className="size-3.5 shrink-0" aria-hidden />
        {label}
      </button>
    </Hint>
  )
}
