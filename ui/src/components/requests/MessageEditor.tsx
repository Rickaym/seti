import { ChevronDown, Pencil, RotateCcw, WrapText } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Hint } from '@/components/Hint'
import { FindableTextarea } from '@/components/find/FindableTextarea'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import type { MessageDraft } from '@/hooks/useMessageEdit'
import { sendsOnKey } from '@/lib/message-edit'
import { messageClamps } from '@/lib/plain-message'
import { cn } from '@/lib/utils'
import { SlackFieldNote } from '@/panels/tasks/SlackFieldNote'

const QUOTE = 'border-l-2 border-border pl-2 text-sm break-words whitespace-pre-wrap text-foreground'

interface Props {
  draft: MessageDraft
  /** The message as its readers will see it, quoted until the user starts editing. */
  shown: string
  tool: string
  /** Cut a long message short until the user opens it, as a notification does. */
  clamp?: boolean
  /** Called once the user opened the whole message. */
  onRead?: () => void
  /** Ctrl or Cmd with Enter: send, through the same guards as the Send button. */
  onSubmit: () => void
}

/** What the edit did, under the text: Edited with Reset, and why it cannot go or wants care. */
function EditLines({ draft, onReset }: { draft: MessageDraft; onReset: () => void }) {
  const { edited, problem, careful, simplified } = draft.state
  if (!edited) {
    return null
  }
  return (
    <div className="flex flex-col gap-0.5 pl-2.5">
      <div className="flex items-center gap-1 text-meta text-muted-foreground">
        <span>Edited</span>
        <Hint text="Restore the agent's text">
          <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={onReset}>
            <RotateCcw />
            Reset
          </Button>
        </Hint>
      </div>
      {problem !== null && (
        <p role="alert" className="text-meta text-destructive">
          {problem}
        </p>
      )}
      {careful !== null && <p className="text-meta text-warning-text">{careful}</p>}
      {simplified !== null && <p className="text-meta text-muted-foreground">{simplified}</p>}
    </div>
  )
}

/** The switch that sends the message so its destination keeps every line break it would join. */
function KeepBreaks({ draft }: { draft: MessageDraft }) {
  const id = useId()
  const breaks = draft.message.breaks
  if (breaks === null) {
    return null
  }
  return (
    <Hint text={breaks.hint}>
      <span className="flex w-fit items-center gap-1.5 pl-2.5 text-meta text-muted-foreground pointer-coarse:min-h-11">
        <Switch id={id} size="sm" checked={draft.keep} onCheckedChange={draft.setKeep} />
        <label htmlFor={id} className="flex items-center gap-1">
          <WrapText aria-hidden className="size-3.5" />
          Line breaks
        </label>
      </span>
    </Hint>
  )
}

/** The message's text in the look of the quote; Enter adds a line, Ctrl or Cmd+Enter sends. */
function MessageBox({
  draft,
  tool,
  onSubmit,
  onDone,
}: Pick<Props, 'draft' | 'tool' | 'onSubmit'> & { onDone: () => void }) {
  const area = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const box = area.current
    box?.focus()
    box?.setSelectionRange(box.value.length, box.value.length)
  }, [])
  return (
    <>
      <FindableTextarea
        ref={area}
        aria-label="Message"
        data-testid="message-editor"
        value={draft.value}
        rows={1}
        aria-invalid={draft.state.problem !== null}
        className={cn(
          QUOTE,
          'min-h-0 resize-none rounded-none border-0 border-l-2 bg-transparent px-0 py-0 pl-2 shadow-none focus-visible:border-primary focus-visible:ring-0 md:text-sm dark:bg-transparent',
        )}
        onChange={(event) => {
          draft.set(event.target.value)
        }}
        onKeyDown={(event) => {
          if (sendsOnKey(event)) {
            event.preventDefault()
            onSubmit()
          }
        }}
        onBlur={() => {
          if (!draft.state.body) {
            onDone()
          }
        }}
      />
      <SlackFieldNote tool={tool} field={draft.message.edit.field} value={draft.value} />
    </>
  )
}

/**
 * A send's message quoted as its readers will see it, which a click, a tap or the pencil turns
 * into its text to edit in place; the request's own buttons send it.
 */
export function MessageEditor({ draft, shown, tool, clamp = false, onRead, onSubmit }: Props) {
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const editing = open || draft.state.body
  const cut = clamp && !expanded && messageClamps(shown)
  const start = () => {
    setOpen(true)
    onRead?.()
  }
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {editing ? (
        <MessageBox
          draft={draft}
          tool={tool}
          onSubmit={onSubmit}
          onDone={() => {
            setOpen(false)
          }}
        />
      ) : (
        <Hint text="Edit the message before it goes">
          <button
            type="button"
            className="focus-ring group flex min-w-0 cursor-text items-start gap-1 text-left pointer-coarse:min-h-11"
            onClick={start}
          >
            <span className="sr-only">Edit message: </span>
            <span data-testid="plain-message" className={cn(QUOTE, 'block min-w-0 flex-1', cut && 'line-clamp-3')}>
              {shown}
            </span>
            <Pencil
              aria-hidden
              className="mt-0.5 size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground"
            />
          </button>
        </Hint>
      )}
      {!editing && cut && (
        <Button
          size="xs"
          variant="ghost"
          className="-ml-2 w-fit text-muted-foreground"
          aria-expanded={false}
          onClick={() => {
            setExpanded(true)
            onRead?.()
          }}
        >
          <ChevronDown />
          More
        </Button>
      )}
      <EditLines
        draft={draft}
        onReset={() => {
          draft.reset()
          setOpen(false)
        }}
      />
      <KeepBreaks draft={draft} />
    </div>
  )
}
