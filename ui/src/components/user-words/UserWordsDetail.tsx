import type { UserWordsAck, UserWordsReceipt } from '@seti/shared'
import { Bot, CheckCheck, Clock, ListChecks, Quote, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { RelativeTime } from '@/components/RelativeTime'
import { PlainMessage } from '@/components/requests/PlainWords'
import { useNow } from '@/hooks/useNow'
import { lapseLine, receiptState, type KnownReceipt } from './user-words'

const WHAT = { message: 'message', answer: 'answer' } as const

const sentenceStart = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

function Section({ icon: Icon, label, children }: { icon: LucideIcon; label: ReactNode; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-1">
      <p className="flex items-center gap-1 text-meta text-muted-foreground">
        <Icon aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0">{label}</span>
      </p>
      {children}
    </section>
  )
}

/**
 * What the user gave: the options picked, which the agent wrote, apart from the words the user
 * typed, and the names of attached files.
 */
function UserPart({ receipt }: { receipt: UserWordsReceipt }) {
  const picked = receipt.picked ?? []
  const said = <RelativeTime iso={receipt.said_at} />
  const files = receipt.files ?? []
  return (
    <>
      {picked.length > 0 && (
        <Section icon={ListChecks} label={<>You picked (the agent&apos;s options) {said}</>}>
          <p className="break-words text-foreground" data-testid="user-words-picked">
            {picked.join(', ')}
          </p>
        </Section>
      )}
      {(receipt.words !== '' || picked.length === 0) && (
        <Section icon={Quote} label={<>You wrote {said}</>}>
          <PlainMessage text={receipt.words} clamp />
          {files.length > 0 && <p className="break-words text-meta text-muted-foreground">Files: {files.join(', ')}</p>}
        </Section>
      )}
    </>
  )
}

/** What the citing agent wrote before the words, always marked as the agent's. */
function AgentPart({ receipt }: { receipt: UserWordsReceipt }) {
  const citer = `@${receipt.handle}`
  const { question } = receipt
  if (question !== undefined) {
    const options = question.options.map((option) => option.label).join(', ')
    return (
      <Section icon={Bot} label={`${citer} asked (the agent's words)`}>
        <PlainMessage text={[question.header, question.prompt].filter((line) => line !== '').join('\n')} clamp />
        {options !== '' && <p className="break-words text-meta text-muted-foreground">Options: {options}</p>}
      </Section>
    )
  }
  if (receipt.before === undefined) {
    return null
  }
  return (
    <Section icon={Bot} label={`${citer} wrote before (the agent's words)`}>
      <PlainMessage text={receipt.before} clamp />
    </Section>
  )
}

/** Whether the recipient read it, whether it still counts, and what the user wrote since. */
function StatePart({ known, to }: { known: KnownReceipt; to: string }) {
  const now = useNow(true, 30_000)
  const { read, lapse } = receiptState(known, now)
  const citer = `@${known.receipt.handle}`
  const { later } = known.receipt
  return (
    <div className="flex flex-col gap-1 border-t border-border pt-2" data-testid="user-words-state">
      <p className="flex items-center gap-1 text-foreground">
        {read === null ? (
          <>
            <Clock aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            Not read yet
          </>
        ) : (
          <>
            <CheckCheck aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span>
              {sentenceStart(to)} read it {read.count === 1 ? 'once' : `${String(read.count)} times`}, first{' '}
              <RelativeTime iso={read.at} />
            </span>
          </>
        )}
      </p>
      {lapse !== null && (
        <p className="text-muted-foreground" data-lapse={lapse}>
          {lapseLine(lapse, citer)}
        </p>
      )}
      {later > 0 && (
        <p className="text-meta text-muted-foreground">
          You had written to {citer} {later === 1 ? 'once more' : `${String(later)} more times`} when it cited them.
        </p>
      )}
    </div>
  )
}

interface DetailProps {
  known: KnownReceipt | null
  /** What the citing agent was told, when Seti's copy is not at hand. */
  ack: UserWordsAck | null
  /** Who the words were shown to, such as `@handle` or `this agent`. */
  to: string
}

/**
 * Seti's copy of the user's words one agent showed another: the words, when they were said and
 * cited, the agent's own text around them, and whether the recipient read them. All plain text.
 */
export function UserWordsDetail({ known, ack, to }: DetailProps) {
  if (known === null) {
    return (
      <p className="text-foreground" data-testid="user-words-detail">
        {ack === null
          ? 'Seti attached your own words to this message.'
          : `Seti attached your ${WHAT[ack.kind]} (${String(ack.characters)} characters) to this message for ${to}.`}
      </p>
    )
  }
  const { receipt, citedAt } = known
  return (
    <div className="flex min-w-0 flex-col gap-2.5 text-ui" data-testid="user-words-detail">
      <p className="break-words text-foreground">
        @{receipt.handle} showed {to} your {WHAT[receipt.kind]}, <RelativeTime iso={citedAt} />. Seti copied it from its
        own records; only you and {to} see it.
      </p>
      <UserPart receipt={receipt} />
      <AgentPart receipt={receipt} />
      <StatePart known={known} to={to} />
    </div>
  )
}
