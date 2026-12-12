import { PencilLine } from 'lucide-react'
import { useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import type { Attachments } from '@/hooks/useAttachments'
import type { DraftAttachment } from '@/lib/attachments'
import { markedName } from '@/lib/markup'
import { cn } from '@/lib/utils'
import { MarkupDialog } from '@/panels/tasks/markup/MarkupDialog'

/** Opens an attached image to draw on; Done puts the marked-up PNG in the attachment's place. */
export function MarkupButton({
  item,
  src,
  attachments,
  className,
}: {
  item: DraftAttachment
  /** The image to draw on; null for a file the browser cannot show, which gets no button. */
  src: string | null
  attachments: Attachments
  className?: string
}) {
  const [open, setOpen] = useState(false)
  if (src === null) {
    return null
  }
  return (
    <>
      <Hint text="Draw numbered pins, boxes or lines on the image">
        <Button
          variant="ghost"
          size="xs"
          aria-label={`Mark up ${item.name}`}
          className={cn('px-1', className)}
          onClick={() => {
            setOpen(true)
          }}
        >
          <PencilLine />
          Mark up
        </Button>
      </Hint>
      {open && (
        <MarkupDialog
          src={src}
          name={item.name}
          onClose={() => {
            setOpen(false)
          }}
          onDone={(png) => {
            setOpen(false)
            attachments.replace(item.key, new File([png], markedName(item.name), { type: 'image/png' }))
          }}
        />
      )}
    </>
  )
}
