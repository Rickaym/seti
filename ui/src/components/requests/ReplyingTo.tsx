import type { PlainReplying } from '@seti/shared'
import { MessagesSquare, Reply } from 'lucide-react'
import { Hint } from '@/components/Hint'

const LABELS = {
  reply: { text: 'Replying to', Icon: Reply },
  start: { text: 'Thread started by', Icon: MessagesSquare },
} as const

/** The writer, with what tells them apart from another of the same name behind a tooltip. */
function Sender({ from, hint }: { from: string; hint: string | null }) {
  if (hint === null) {
    return <span>{from}</span>
  }
  return (
    <Hint text={hint}>
      <span data-testid="replying-sender" className="underline decoration-dotted underline-offset-2">
        {from}
      </span>
    </Hint>
  )
}

/**
 * What a reply answers, as the agent's earlier read showed it: the thread or place, who wrote
 * the message and when, and its first lines. Other people's words, shown only as plain text.
 * When the read showed only the thread's first message, the block says who started the thread.
 */
export function ReplyingTo({ replying }: { replying: PlainReplying | undefined }) {
  if (replying === undefined) {
    return null
  }
  const { text, Icon } = LABELS[replying.kind]
  const { from, at } = replying
  return (
    <figure
      data-testid="replying-to"
      className="flex min-w-0 flex-col gap-0.5 rounded-md border-l-2 border-border bg-muted/50 px-2 py-1 text-xs"
    >
      <figcaption className="flex items-center gap-1 text-muted-foreground">
        <Icon aria-hidden className="size-3.5 shrink-0" />
        {text}
      </figcaption>
      <p data-testid="replying-where" className="font-medium break-words text-foreground">
        {replying.where}
      </p>
      {(from !== null || at !== null) && (
        <p data-testid="replying-from" className="break-words text-muted-foreground">
          {from !== null && <Sender from={from} hint={replying.fromHint} />}
          {from !== null && at !== null && ', '}
          {at}
        </p>
      )}
      {replying.excerpt !== null && (
        <blockquote
          data-testid="replying-excerpt"
          className="line-clamp-3 break-words whitespace-pre-line text-foreground"
        >
          {replying.excerpt}
        </blockquote>
      )}
    </figure>
  )
}
