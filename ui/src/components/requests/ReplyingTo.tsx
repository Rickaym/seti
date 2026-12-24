import type { PlainReplying } from '@seti/shared'
import { Reply } from 'lucide-react'

/**
 * What a reply answers, as the agent's earlier read showed it: the thread or place, who wrote
 * the message and when, and its first lines. Other people's words, shown only as plain text.
 */
export function ReplyingTo({ replying }: { replying: PlainReplying | undefined }) {
  if (replying === undefined) {
    return null
  }
  const byline = [replying.from, replying.at].filter((part) => part !== null).join(', ')
  return (
    <figure
      data-testid="replying-to"
      className="flex min-w-0 flex-col gap-0.5 rounded-md border-l-2 border-border bg-muted/50 px-2 py-1 text-xs"
    >
      <figcaption className="flex items-center gap-1 text-muted-foreground">
        <Reply aria-hidden className="size-3.5 shrink-0" />
        Replying to
      </figcaption>
      <p data-testid="replying-where" className="font-medium break-words text-foreground">
        {replying.where}
      </p>
      {byline !== '' && (
        <p data-testid="replying-from" className="break-words text-muted-foreground">
          {byline}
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
