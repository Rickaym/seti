import type { PlainEmail, RequestPlain } from '@seti/shared'
import { ChevronDown, Paperclip, Pencil, PenLine } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { MessageDraft } from '@/hooks/useMessageEdit'
import { sendsOnKey } from '@/lib/message-edit'
import { MessageEditor } from './MessageEditor'
import { PlainMessage } from './PlainWords'
import { ReplyingTo } from './ReplyingTo'

/** The most addresses a header line shows before "and N more". */
const SHOWN = 3

const LABEL = 'w-14 shrink-0 text-muted-foreground'
const ROW = 'flex min-w-0 items-baseline gap-2'

/** One header line, To, Cc or Bcc, with every address in full, the rest behind "and N more". */
function Recipients({ label, addresses }: { label: string; addresses: readonly string[] }) {
  const [open, setOpen] = useState(false)
  if (addresses.length === 0) {
    return null
  }
  const hidden = addresses.length - SHOWN
  const shown = open || hidden <= 0 ? addresses : addresses.slice(0, SHOWN)
  return (
    <div className={ROW}>
      <dt className={LABEL}>{label}</dt>
      <dd className="flex min-w-0 flex-col" data-testid={`email-${label.toLowerCase()}`}>
        {shown.map((address) => (
          <span key={address} className="break-all text-foreground">
            {address}
          </span>
        ))}
        {!open && hidden > 0 && (
          <Button
            size="xs"
            variant="ghost"
            className="-ml-2 w-fit text-muted-foreground"
            aria-expanded={false}
            onClick={() => {
              setOpen(true)
            }}
          >
            <ChevronDown />
            and {hidden} more
          </Button>
        )}
      </dd>
    </div>
  )
}

/** The subject as an editable line: a tap turns it into a field; Ctrl or Cmd+Enter sends. */
function SubjectEditor({ draft, onSubmit }: { draft: MessageDraft; onSubmit: () => void }) {
  const [open, setOpen] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const value = draft.subject ?? ''
  const edited = value !== draft.message.subject
  useEffect(() => {
    if (open) {
      field.current?.focus()
    }
  }, [open])
  if (open || edited) {
    return (
      <Input
        ref={field}
        aria-label="Subject"
        value={value}
        placeholder="No subject"
        className="h-7 min-w-0 px-1.5"
        onChange={(event) => {
          draft.setSubject(event.target.value.replace(/[\r\n]+/g, ' '))
        }}
        onKeyDown={(event) => {
          if (sendsOnKey(event)) {
            event.preventDefault()
            onSubmit()
          }
        }}
        onBlur={() => {
          setOpen(false)
        }}
      />
    )
  }
  return (
    <Hint text="Edit the subject before it goes">
      <button
        type="button"
        className="focus-ring group flex min-w-0 cursor-text items-start gap-1 text-left pointer-coarse:min-h-11"
        onClick={() => {
          setOpen(true)
        }}
      >
        <span className="sr-only">Edit subject: </span>
        <SubjectText subject={value} />
        <Pencil aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" />
      </button>
    </Hint>
  )
}

function SubjectText({ subject }: { subject: string }) {
  return subject.trim() === '' ? (
    <span className="text-muted-foreground">No subject</span>
  ) : (
    <span className="break-words text-foreground">{subject}</span>
  )
}

/** To, Cc, Bcc and Subject, each on its own line when the email has it; Bcc is never hidden. */
function Header({ email, draft, onSubmit }: { email: PlainEmail; draft: MessageDraft | null; onSubmit: () => void }) {
  const editable = draft !== null && draft.subject !== null
  return (
    <dl className="flex flex-col gap-0.5 text-xs" data-testid="email-header">
      <Recipients label="To" addresses={email.to} />
      <Recipients label="Cc" addresses={email.cc} />
      <Recipients label="Bcc" addresses={email.bcc} />
      {email.subject !== null && (
        <div className={ROW}>
          <dt className={LABEL}>Subject</dt>
          <dd className="min-w-0 flex-1" data-testid="email-subject">
            {editable ? <SubjectEditor draft={draft} onSubmit={onSubmit} /> : <SubjectText subject={email.subject} />}
          </dd>
        </div>
      )}
    </dl>
  )
}

/** What comes with the text: the files it attaches, and the signature Gmail adds. */
function Extras({ email }: { email: PlainEmail }) {
  return (
    <>
      {email.attachments.length > 0 && (
        <p className="flex items-start gap-1 text-xs text-foreground">
          <Paperclip aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span className="break-all">{email.attachments.join(', ')}</span>
        </p>
      )}
      {email.signature && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <PenLine aria-hidden className="size-3.5 shrink-0" />
          with your signature
        </p>
      )}
    </>
  )
}

interface Props {
  plain: RequestPlain
  email: PlainEmail
  tool: string
  /** The subject and text as the user edits them in place; null where they show as sent. */
  draft: MessageDraft | null
  /** Cut a long text short until the user opens it, as a notification does. */
  clamp?: boolean
  onRead?: () => void
  /** Ctrl or Cmd with Enter: send, through the same guards as the Send button. */
  onSubmit: () => void
}

/**
 * An email as it reads: who it goes to, its subject, the message it answers, its text quoted,
 * then what comes with it.
 */
export function EmailView({ plain, email, tool, draft, clamp = false, onRead, onSubmit }: Props) {
  const body = plain.message
  const read = onRead === undefined ? {} : { onRead }
  return (
    <div className="flex min-w-0 flex-col gap-1" data-testid="email-view">
      <Header email={email} draft={draft} onSubmit={onSubmit} />
      <ReplyingTo replying={plain.replying} card={{ subject: email.subject }} />
      {body !== null && draft !== null && (
        <MessageEditor draft={draft} shown={body} tool={tool} clamp={clamp} {...read} onSubmit={onSubmit} />
      )}
      {body !== null && draft === null && <PlainMessage text={body} clamp={clamp} {...read} />}
      <Extras email={email} />
    </div>
  )
}
