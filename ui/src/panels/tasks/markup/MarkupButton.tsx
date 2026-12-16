import { PencilLine } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import type { Attachments } from '@/hooks/useAttachments'
import type { DraftAttachment } from '@/lib/attachments'
import { notesRefusal } from '@/lib/line-notes'
import { markedName } from '@/lib/markup'
import { cn } from '@/lib/utils'
import { LineNotesDialog } from '@/panels/tasks/markup/LineNotesDialog'
import { MarkupDialog } from '@/panels/tasks/markup/MarkupDialog'

/** The chip's Mark up button, with the count of marks it holds; a refusal says why it is off. */
function MarkupButton({
  name,
  hint,
  count = 0,
  refusal = null,
  className,
  dialog,
}: {
  name: string
  hint: string
  count?: number
  refusal?: string | null
  className?: string | undefined
  dialog: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const noted = `${String(count)} ${count === 1 ? 'note' : 'notes'}`
  const close = () => {
    setOpen(false)
  }
  return (
    <>
      <Hint text={refusal ?? hint}>
        <Button
          variant="ghost"
          size="xs"
          aria-label={count > 0 ? `Mark up ${name}, ${noted}` : `Mark up ${name}`}
          aria-disabled={refusal !== null}
          className={cn('px-1 aria-disabled:cursor-not-allowed aria-disabled:opacity-50', className)}
          onClick={() => {
            setOpen(refusal === null)
          }}
        >
          <PencilLine />
          Mark up
          {count > 0 && (
            <span data-slot="markup-count" className="rounded-full bg-muted px-1.5 tabular-nums">
              {count}
            </span>
          )}
        </Button>
      </Hint>
      {open && dialog(close)}
    </>
  )
}

/**
 * Mark up for a draft file: an image takes pins and boxes and goes as a PNG in its place; a text
 * file takes notes on its lines, sent below the message. Other files get no button.
 */
export function AttachmentMarkup({
  item,
  src,
  attachments,
  className,
}: {
  item: DraftAttachment
  /** The image to draw on; null for a file the browser cannot show as one. */
  src: string | null
  attachments: Attachments
  className?: string
}) {
  if (src !== null) {
    return (
      <MarkupButton
        name={item.name}
        hint="Draw numbered pins, boxes or lines on the image"
        className={className}
        dialog={(close) => (
          <MarkupDialog
            src={src}
            name={item.name}
            onClose={close}
            onDone={(png) => {
              close()
              attachments.replace(item.key, new File([png], markedName(item.name), { type: 'image/png' }))
            }}
          />
        )}
      />
    )
  }
  if (item.kind !== 'text' || (item.staged === null && item.text === undefined)) {
    return null
  }
  return (
    <MarkupButton
      name={item.name}
      hint="Add notes to lines of the file"
      count={item.notes?.length ?? 0}
      refusal={notesRefusal(item.lines)}
      className={className}
      dialog={(close) => (
        <LineNotesDialog
          name={item.name}
          load={async () => attachments.textOf(item)}
          notes={item.notes ?? []}
          onClose={close}
          onDone={(notes) => {
            close()
            attachments.setNotes(item.key, notes)
          }}
        />
      )}
    />
  )
}
