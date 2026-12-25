import {
  plainActionLine,
  plainThread,
  REQUEST_ASK_LABELS,
  UNRECOGNISED_NOTE,
  type PermissionRequest,
  type RequestAsk,
  type RequestPlain,
} from '@seti/shared'
import {
  ChevronDown,
  CircleCheck,
  FilePen,
  Hand,
  KeyRound,
  MessageCircleQuestion,
  Plug,
  Send,
  Share2,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { Hint } from '@/components/Hint'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { plainLine } from '@/components/markdown-text/parsed'
import { Reveal } from '@/components/motion/Reveal'
import { useFoldGlide } from '@/components/motion/use-fold-glide'
import { NoticeCard } from '@/components/notices/NoticeCard'
import { Button } from '@/components/ui/button'
import { useArming } from '@/hooks/useArming'
import { useMessageEdit, type MessageDraft } from '@/hooks/useMessageEdit'
import { markedHidden } from '@/lib/hidden-marks'
import { keptPlain } from '@/lib/message-edit'
import { CHEVRON_TURN } from '@/lib/motion'
import { messageClamps, saysUnrecognised } from '@/lib/plain-message'
import { headlineOf } from '@/lib/replying'
import { callJson } from '@/lib/request-call'
import { middleTruncate, noticeText, type NoticeItem } from '@/lib/request-notices'
import { noticeAsk, quickAnswers } from '@/lib/request-weight'
import { cn } from '@/lib/utils'
import { CallBlock } from './CallBlock'
import { CardInfo } from './CardInfo'
import { EmailView } from './EmailView'
import { MessageEditor } from './MessageEditor'
import { NoticeActions } from './NoticeActions'
import { PlainMessage, PlainWords } from './PlainWords'
import { ReplyingTo } from './ReplyingTo'
import type { Settled } from './use-answer'

export const ASK_ICONS: Record<RequestAsk, LucideIcon> = {
  secret: KeyRound,
  connection: Plug,
  send_key: Send,
  permission: Hand,
  question: MessageCircleQuestion,
  change: FilePen,
  share: Share2,
}

interface CardProps {
  item: NoticeItem
  /** Changes each time the stack moves, which arms the answer buttons again, as new buttons do. */
  layout: number
  /** How an answer from this notification ended; null while none was sent. */
  settled: Settled | null
  onSettled: (settled: Settled) => void
  onOpen: () => void
  onDismiss: () => void
}

function Outcome({ settled }: { settled: Settled }) {
  const Icon = settled.ok ? CircleCheck : TriangleAlert
  return (
    <p
      role={settled.ok ? 'status' : 'alert'}
      className={cn('flex items-start gap-1.5 text-xs', settled.ok ? 'text-muted-foreground' : 'text-destructive')}
    >
      <Icon className="mt-px size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">{settled.ok ? settled.text : `Not sent: ${settled.text}`}</span>
    </p>
  )
}

interface TextProps {
  id: string
  agent: string
  /** The request as written: the tool and its command, or the agent's question. */
  full: string
  /** The agent's own words, drawn as Markdown; a command is never. */
  prose: boolean
  onOpen: () => void
}

/** The request's text in the button: a command as written, the agent's words with their Markdown. */
function Written({ full, line, prose, expanded }: { full: string; line: string; prose: boolean; expanded: boolean }) {
  return prose ? <MarkdownLine text={full} /> : <>{expanded ? full : line}</>
}

/** The request as written, cut to two lines with More to show all of it. */
function WrittenText({ id, agent, full, prose, onOpen }: TextProps) {
  const [expanded, setExpanded] = useState(false)
  const text = useRef<HTMLButtonElement>(null)
  const fold = useFoldGlide(text, expanded, setExpanded)
  const line = middleTruncate(full)
  const words = prose ? plainLine(full) : full
  return (
    <>
      <Hint text={<span className="break-all">{words}</span>}>
        <button
          ref={text}
          id={id}
          type="button"
          aria-label={`Open ${agent}: ${words}`}
          className={cn(
            'focus-ring text-left text-sm hover:underline pointer-coarse:min-h-11',
            expanded ? 'break-all whitespace-pre-wrap' : 'line-clamp-2 break-all',
          )}
          onClick={onOpen}
        >
          <Written full={full} line={line} prose={prose} expanded={expanded} />
        </button>
      </Hint>
      {line !== full && (
        <Button
          size="xs"
          variant="ghost"
          className="-ml-2 w-fit text-muted-foreground"
          aria-expanded={fold.expanded}
          onClick={fold.toggle}
        >
          <ChevronDown className={cn(CHEVRON_TURN, fold.expanded && 'rotate-180')} />
          {fold.expanded ? 'Less' : 'More'}
        </Button>
      )}
    </>
  )
}

/** The send's message, to edit in place where the notification can send it, else quoted. */
function Message({ plain, tool, draft, onRead, onSend }: Omit<PlainProps, 'raw'>) {
  if (plain.email !== null) {
    return (
      <EmailView plain={plain} email={plain.email} tool={tool} draft={draft} clamp onRead={onRead} onSubmit={onSend} />
    )
  }
  if (plain.message === null) {
    return null
  }
  if (draft === null) {
    return <PlainMessage text={plain.message} clamp onRead={onRead} />
  }
  return <MessageEditor draft={draft} shown={plain.message} tool={tool} clamp onRead={onRead} onSubmit={onSend} />
}

/** The request in Seti's plain words, with the call as written under Command or Details. */
function PlainText({ id, agent, onOpen, plain, raw, ...message }: TextProps & PlainProps) {
  const [shown, setShown] = useState(false)
  const said = `${plain.actions.map(plainActionLine).join('; ')}${plainThread(plain)}`
  return (
    <>
      <button
        id={id}
        type="button"
        aria-label={`Open ${agent}: ${said}`}
        className="focus-ring text-left text-sm hover:underline pointer-coarse:min-h-11"
        onClick={onOpen}
      >
        <PlainWords plain={plain} bare quiet />
      </button>
      {plain.email === null && <ReplyingTo replying={plain.replying} card={{ headline: headlineOf(plain) }} />}
      <Message plain={plain} {...message} />
      <div className="flex items-center gap-2">
        <Hint text={raw.hint}>
          <Button
            size="xs"
            variant="ghost"
            className="-ml-2 w-fit text-muted-foreground"
            aria-expanded={shown}
            onClick={() => {
              setShown((was) => !was)
            }}
          >
            <ChevronDown className={cn(CHEVRON_TURN, shown && 'rotate-180')} />
            {raw.label}
          </Button>
        </Hint>
        <CardInfo lines={saysUnrecognised(plain) ? [{ key: 'unrecognised', text: UNRECOGNISED_NOTE }] : []} />
      </div>
      <Reveal open={shown}>
        <CallBlock
          readable={raw.text === null ? null : <code>{markedHidden(raw.text).text}</code>}
          noun={raw.noun}
          json={raw.json}
          className="max-h-48 rounded-md bg-muted px-1.5 py-1 text-meta"
        />
      </Reveal>
    </>
  )
}

interface PlainProps {
  plain: RequestPlain
  raw: Raw
  tool: string
  /** The message as the user edits it in place; null where the notification cannot send it. */
  draft: MessageDraft | null
  /** Called once the user opened a message the notification cut short. */
  onRead: () => void
  /** Presses Send, as Ctrl or Cmd+Enter in the message does. */
  onSend: () => void
}

/** What the Command or Details toggle reveals: the call as one line, with its JSON one tap on. */
interface Raw {
  label: string
  hint: string
  text: string | null
  noun: string
  json: string
}

function rawOf(request: PermissionRequest): Raw {
  const text = request.summary === '' ? null : request.summary
  const json = callJson(request)
  if (request.tool_name.startsWith('mcp__')) {
    return {
      label: 'Details',
      hint: 'The server, the tool and its arguments as the agent sent them',
      text,
      noun: 'call',
      json,
    }
  }
  return { label: 'Command', hint: 'The command as the agent wrote it', text, noun: 'command', json }
}

/**
 * The permission a notification shows, its message as the user edits it where Send is offered,
 * and whether a message cut short is still unread.
 */
function useNoticeMessage(item: NoticeItem, light: boolean) {
  const request = item.notice.kind === 'permission' ? item.notice.request : null
  const draft = useMessageEdit(light ? request : null)
  const [read, setRead] = useState(false)
  const message = request?.plain?.message ?? null
  const unread = message !== null && !read && messageClamps(message)
  const plain = request?.plain ?? null
  return { request, plain: plain === null ? null : keptPlain(plain, draft?.keep === true), draft, unread, setRead }
}

/** One request as a calm notification: who asks, what, when, and the buttons its weight allows. */
export function RequestNoticeCard({ item, layout, settled, onSettled, onOpen, onDismiss }: CardProps) {
  const answers = quickAnswers(item.notice)
  const gate = useArming(`${String(layout)}:${answers.weight}`)
  const textId = useId()
  const ask = noticeAsk(item.notice)
  const label = REQUEST_ASK_LABELS[ask]
  const full = noticeText(item.notice)
  const { request, plain, draft, unread, setRead } = useNoticeMessage(item, answers.weight === 'light')
  const sendRef = useRef<HTMLButtonElement>(null)
  const done = settled?.ok === true
  const text = { id: textId, agent: item.agent, full, prose: item.notice.kind === 'question', onOpen }
  return (
    <NoticeCard
      kind="request"
      head={{ icon: ASK_ICONS[ask], label, tone: 'info', source: item.agent, at: item.at, count: 1 }}
      noticeKey={item.key}
      describedBy={textId}
      dismissHint="Dismiss; the request still waits"
      onDismiss={onDismiss}
    >
      {plain === null || request === null ? (
        <WrittenText {...text} />
      ) : (
        <PlainText
          {...text}
          plain={plain}
          raw={rawOf(request)}
          tool={request.tool_name}
          draft={done ? null : draft}
          onRead={() => {
            setRead(true)
          }}
          onSend={() => {
            sendRef.current?.click()
          }}
        />
      )}
      {settled !== null && <Outcome settled={settled} />}
      {!done && (
        <NoticeActions
          answers={answers}
          unread={unread}
          draft={draft}
          sendRef={sendRef}
          agent={item.agent}
          permission={request}
          question={item.notice.kind === 'question' ? (item.notice.questions[0] ?? null) : null}
          gate={gate}
          onOpen={onOpen}
          onSettled={onSettled}
        />
      )}
    </NoticeCard>
  )
}
