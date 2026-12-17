import type { DeskBlock, DeskField, DeskThreadCard } from '@seti/shared'
import { Circle, CircleCheck, CircleDot, ExternalLink, LoaderCircle, Reply, Send } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { DeskFields } from './DeskFields'
import { DeskText } from './DeskText'
import { agentWords } from './agent-mark'
import { sendToDesk } from './desk-send'
import { ready, submittedValues, type DeskValues } from './desk-values'

/** A stored link block: the address as the server wrote it, and its host. */
type ShownBlock = Exclude<DeskBlock, { kind: 'link' }> | (Extract<DeskBlock, { kind: 'link' }> & { host: string })

interface ShownCard {
  title: string
  blocks: ShownBlock[]
  ask?: { choices: string[] } | { fields: string[]; submit: string }
}

const isCard = (card: unknown): card is ShownCard =>
  typeof card === 'object' && card !== null && 'title' in card && 'blocks' in card && Array.isArray(card.blocks)

const STEP = {
  done: { icon: CircleCheck, ink: 'text-success' },
  now: { icon: CircleDot, ink: 'text-(--agent)' },
  todo: { icon: Circle, ink: 'text-muted-foreground/60' },
} as const

function Block({ block }: { block: ShownBlock }) {
  switch (block.kind) {
    case 'text':
      return <DeskText text={block.text} />
    case 'status':
      return (
        <p className="flex items-center gap-2 text-ui text-muted-foreground">
          <LoaderCircle className="size-3.5" aria-hidden />
          {block.text}
        </p>
      )
    case 'facts':
      return (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-[10px] bg-muted/60 px-3 py-2 text-ui">
          {block.rows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="text-foreground">{row.value}</dd>
            </div>
          ))}
        </dl>
      )
    case 'steps':
      return (
        <ol className="space-y-1.5 text-ui">
          {block.items.map((item) => {
            const { icon: Icon, ink } = STEP[item.state]
            return (
              <li key={item.label} className="flex items-start gap-2.5">
                <Icon className={cn('mt-0.5 size-4 shrink-0', ink)} aria-label={item.state} />
                <span className={item.state === 'done' ? 'text-muted-foreground' : 'text-foreground'}>
                  {item.label}
                </span>
              </li>
            )
          })}
        </ol>
      )
    case 'link':
      return (
        <a
          href={block.url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="flex w-fit max-w-full items-center gap-2 rounded-[10px] border border-border px-3 py-1.5 text-ui text-foreground hover:bg-muted/50 pointer-coarse:min-h-11"
        >
          <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate">{block.label}</span>
          <span data-testid="link-host" className="shrink-0 text-meta text-muted-foreground">
            {block.host}
          </span>
        </a>
      )
  }
}

interface AskProps {
  taskId: string
  cardId: number
  ask: NonNullable<ShownCard['ask']>
  fields: readonly DeskField[]
  live: boolean
  onSent: () => void
}

/** What the card asks: its choices as buttons, or the desk's fields it names with a submit. */
function CardAsk({ taskId, cardId, ask, fields, live, onSent }: AskProps) {
  const [values, setValues] = useState<DeskValues>({})
  const [busy, setBusy] = useState(false)
  const run = async (input: Parameters<typeof sendToDesk>[1]) => {
    setBusy(true)
    if (await sendToDesk(taskId, input)) {
      onSent()
    }
    setBusy(false)
  }
  if ('choices' in ask) {
    return (
      <div role="group" aria-label="Choices" className="flex flex-wrap gap-2 pt-0.5">
        {ask.choices.map((choice) => (
          <Button
            key={choice}
            size="sm"
            variant="outline"
            disabled={!live || busy}
            className="h-8 rounded-[10px] pointer-coarse:min-h-11"
            onClick={() => void run({ card: cardId, choice })}
          >
            <Reply />
            {choice}
          </Button>
        ))}
      </div>
    )
  }
  const asked = ask.fields.flatMap((id) => fields.filter((field) => field.id === id))
  return (
    <div className="space-y-2.5 pt-0.5">
      <DeskFields
        fields={asked}
        values={values}
        onChange={(id, value) => {
          setValues((now) => ({ ...now, [id]: value }))
        }}
      />
      <Button
        size="sm"
        disabled={!live || busy || !ready(asked, values)}
        className="h-8 rounded-[10px] pointer-coarse:min-h-11"
        onClick={() => void run({ card: cardId, values: submittedValues(asked, values) })}
      >
        <Send />
        {ask.submit}
      </Button>
    </div>
  )
}

const timeOf = (at: string) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

interface DeskCardViewProps {
  taskId: string
  agent: string
  entry: DeskThreadCard
  fields: readonly DeskField[]
  /** The newest card that asks, the only one whose answers Seti takes. */
  live: boolean
  onSent: () => void
}

/**
 * One card the agent showed, under a header the card cannot change: the agent's colour, the word
 * Agent and its name, quoted when it starts like Seti, so no card reads as Seti's own. Then its
 * title, its blocks, and what it asks while it is the desk's newest question and unanswered.
 */
export function DeskCardView({ taskId, agent, entry, fields, live, onSent }: DeskCardViewProps) {
  if (!isCard(entry.card)) {
    return null
  }
  const { blocks, ask } = entry.card
  const title = agentWords(entry.card.title)
  return (
    <article
      aria-label={title}
      className="mr-auto w-full max-w-[92%] space-y-2.5 rounded-[16px] border border-border bg-card px-4.5 pt-3 pb-3.5 shadow-xs max-md:max-w-full max-md:px-3.5"
    >
      <header className="flex items-center gap-2 text-meta text-muted-foreground">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-(--agent)" />
        <span data-testid="card-agent" className="min-w-0 truncate">
          <span className="font-medium text-foreground">Agent</span> {agentWords(agent)}
        </span>
        <span aria-hidden>{'\u00b7'}</span>
        <time dateTime={entry.updated_at}>{timeOf(entry.updated_at)}</time>
      </header>
      <h3 className="text-ui font-semibold text-foreground">{title}</h3>
      {blocks.map((block, index) => (
        <Block key={`${String(index)}:${block.kind}`} block={block} />
      ))}
      {ask !== undefined && (
        <CardAsk taskId={taskId} cardId={entry.id} ask={ask} fields={fields} live={live} onSent={onSent} />
      )}
      {ask !== undefined && entry.answered && <p className="text-meta text-muted-foreground">Answered</p>}
    </article>
  )
}
