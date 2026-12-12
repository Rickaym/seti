import { useRef, type ReactNode } from 'react'
import { MessageFindBar } from '@/components/find/FindBar'
import { FindButton } from '@/components/find/FindButton'
import { useFind, type FindState } from '@/components/find/useFind'
import { RETRYING_LABEL } from '@/hooks/useClientSend'
import { useCoarsePointer } from '@/hooks/useMedia'
import { IDLE_COMMANDS } from '@/lib/command-catalog'
import { CalmMessageBox, CalmSend, CalmStop, CALM_FIELD } from '@/panels/tasks/CalmMessageBox'
import { CommandField } from '@/panels/tasks/CommandField'

function hintFor(replying: boolean, touch: boolean): string {
  if (touch) {
    return replying ? 'Stop ends the reply; what the EA said so far stays.' : 'Send asks the EA.'
  }
  return replying ? 'Esc stops the reply; what the EA said so far stays.' : 'Enter sends, Ctrl+Enter adds a line.'
}

interface CalmEaBoxProps {
  field: ReactNode
  find: FindState
  touch: boolean
  replying: boolean
  blocked: boolean
  /** The line under the box on a keyboard. */
  hint: string
  /** Why sending waits, shown over the box on a touch screen, which has no line under it. */
  notice: string | null
  onSend: () => void
  onStop: () => void
}

/** The EA's reply box in the Calm layout: the agents' rounded box with Send or Stop inside. */
function CalmEaBox({ field, find, touch, replying, blocked, hint, notice, onSend, onStop }: CalmEaBoxProps) {
  const box = useRef<HTMLDivElement>(null)
  const above = (
    <>
      <MessageFindBar find={find} editable />
      {touch && notice !== null && <p className="px-1 text-xs text-muted-foreground">{notice}</p>}
    </>
  )
  const bar = (
    <>
      <span className="flex-1" />
      {touch && <FindButton find={find} />}
      {replying ? (
        <CalmStop what="reply" onStop={onStop} />
      ) : (
        <CalmSend label="Send" disabled={blocked} onSend={onSend} />
      )}
    </>
  )
  return <CalmMessageBox box={box} above={above} attachments={null} field={field} bar={bar} hint={hint} touch={touch} />
}

/** The reply box of the EA chat: the task composer's field, with Enter to send as in a chat. */
export function EaComposer({
  draft,
  onDraftChange,
  replying,
  retrying,
  disabled,
  onSend,
  onStop,
}: {
  draft: string
  onDraftChange: (draft: string) => void
  replying: boolean
  /** The typed message waits to be sent again after a network fault. */
  retrying: boolean
  /** Why nothing can be sent now, or null. */
  disabled: string | null
  onSend: (text: string) => void
  onStop: () => void
}) {
  const touch = useCoarsePointer()
  const find = useFind()
  const blocked = replying || disabled !== null || draft.trim() === ''
  const send = () => {
    if (!blocked) {
      onSend(draft.trim())
    }
  }
  const notice = disabled ?? (retrying ? RETRYING_LABEL : null)
  const hint = notice ?? hintFor(replying, touch)
  const field = (
    <CommandField
      value={draft}
      onChange={onDraftChange}
      commands={IDLE_COMMANDS}
      label="Message the EA"
      placeholder="Ask the EA"
      rows={1}
      placement="above"
      primary
      enterSends={!touch}
      onSubmit={send}
      find={find}
      className={CALM_FIELD}
    />
  )
  return (
    <CalmEaBox
      field={field}
      find={find}
      touch={touch}
      replying={replying}
      blocked={blocked}
      hint={hint}
      notice={notice}
      onSend={send}
      onStop={onStop}
    />
  )
}
