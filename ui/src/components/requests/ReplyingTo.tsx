import { inQuotes, type PlainReplying } from '@seti/shared'
import { MessagesSquare, Reply } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { placeRepeats, type ReplyCard } from '@/lib/replying'
import { FoldedBody } from '@/panels/tasks/FoldedBody'

const LABELS = {
  reply: { text: 'Replying to', Icon: Reply, nobody: 'a message' },
  start: { text: 'Thread started by', Icon: MessagesSquare, nobody: 'someone' },
} as const

/** The writer, with what tells them apart from another of the same name behind a tooltip. */
function Sender({ from, hint }: { from: string; hint: string | null }) {
  const name = (
    <span
      data-testid="replying-sender"
      className={hint === null ? 'text-foreground' : 'text-foreground underline decoration-dotted underline-offset-2'}
    >
      {from}
    </span>
  )
  return hint === null ? name : <Hint text={hint}>{name}</Hint>
}

interface Props {
  replying: PlainReplying | undefined
  card: ReplyCard
}

/** The thread or place, only where the card does not already say it. */
function Place({ replying, card }: Props & { replying: PlainReplying }) {
  if (placeRepeats(replying, card)) {
    return null
  }
  const email = 'subject' in card
  return (
    <>
      {email ? ' on ' : ' in '}
      <span data-testid="replying-where" className="text-foreground">
        {email ? inQuotes(replying.where) : replying.where}
      </span>
    </>
  )
}

/**
 * What a reply answers, as the agent's earlier read showed it: who wrote it and when on one line,
 * the place only when the card does not name it, then its text, folded to three lines. Other
 * people's words, shown only as plain text.
 */
export function ReplyingTo({ replying, card }: Props) {
  if (replying === undefined) {
    return null
  }
  const { text, Icon, nobody } = LABELS[replying.kind]
  const { from, at, excerpt } = replying
  return (
    <figure
      data-testid="replying-to"
      className="flex min-w-0 flex-col gap-0.5 rounded-md border-l-2 border-border bg-muted/50 px-2 py-1 text-xs"
    >
      <figcaption data-testid="replying-meta" className="flex min-w-0 items-start gap-1 text-muted-foreground">
        <Icon aria-hidden className="mt-px size-3.5 shrink-0" />
        <span className="min-w-0 break-words">
          {text} {from === null ? nobody : <Sender from={from} hint={replying.fromHint} />}
          <Place replying={replying} card={card} />
          {at !== null && <span data-testid="replying-at">, {at}</span>}
        </span>
      </figcaption>
      {excerpt !== null && (
        <FoldedBody className="break-words text-foreground" bounded="Message being answered">
          <blockquote data-testid="replying-excerpt" className="whitespace-pre-line">
            {excerpt}
          </blockquote>
          {replying.cut && <p className="mt-1 text-muted-foreground">The rest of its text is not shown here</p>}
        </FoldedBody>
      )}
    </figure>
  )
}
