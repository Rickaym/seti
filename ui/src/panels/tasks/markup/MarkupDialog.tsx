import { Eraser, MapPin, PenLine, Square, Undo2, type LucideIcon } from 'lucide-react'
import { useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { canvasPng, type MarkTool } from '@/lib/markup'
import { toast } from '@/lib/toast'
import { MarkupShell, TOUCH } from '@/panels/tasks/markup/MarkupShell'
import { useMarkupCanvas, type MarkupCanvas } from '@/panels/tasks/markup/useMarkupCanvas'

const PRESSED = 'aria-pressed:border-input aria-pressed:bg-accent aria-pressed:text-foreground'

const TOOLS: readonly { tool: MarkTool; label: string; hint: string; Icon: LucideIcon }[] = [
  { tool: 'pin', label: 'Pin', hint: 'Tap to drop a numbered pin you can refer to in the message', Icon: MapPin },
  { tool: 'box', label: 'Box', hint: 'Drag to draw a box round something', Icon: Square },
  { tool: 'pen', label: 'Pen', hint: 'Draw freehand', Icon: PenLine },
]

function Toolbar({ markup }: { markup: MarkupCanvas }) {
  const empty = markup.marks.length === 0
  return (
    <div role="toolbar" aria-label="Markup tools" className="flex flex-wrap items-center gap-1.5">
      {TOOLS.map(({ tool, label, hint, Icon }) => (
        <Hint key={tool} text={hint}>
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={markup.tool === tool}
            className={`${TOUCH} ${PRESSED}`}
            onClick={() => {
              markup.setTool(tool)
            }}
          >
            <Icon />
            {label}
          </Button>
        </Hint>
      ))}
      <span className="ml-auto flex gap-1.5">
        <Hint text="Take back the last mark (Ctrl+Z)">
          <Button variant="ghost" size="sm" className={TOUCH} disabled={empty} onClick={markup.undo}>
            <Undo2 />
            Undo
          </Button>
        </Hint>
        <Hint text="Remove every mark">
          <Button variant="ghost" size="sm" className={TOUCH} disabled={empty} onClick={markup.clear}>
            <Eraser />
            Clear
          </Button>
        </Hint>
      </span>
    </div>
  )
}

function Surface({
  markup,
  canvas,
  name,
}: {
  markup: MarkupCanvas
  canvas: RefObject<HTMLCanvasElement | null>
  name: string
}) {
  if (markup.failed) {
    return <p className="text-muted-foreground">This image cannot be opened for marking up.</p>
  }
  return (
    <div className="flex min-h-0 justify-center">
      <canvas
        ref={canvas}
        aria-label={`Marking up ${name}`}
        width={markup.image?.naturalWidth ?? 0}
        height={markup.image?.naturalHeight ?? 0}
        className="h-auto max-h-[calc(100dvh-17rem)] w-auto max-w-full cursor-crosshair touch-none ring-1 ring-border select-none"
        {...markup.pointer}
      />
    </div>
  )
}

/** Draws pins, boxes and strokes on an image; Done hands back the marked-up copy as a PNG. */
export function MarkupDialog({
  src,
  name,
  onDone,
  onClose,
}: {
  src: string
  name: string
  onDone: (png: Blob) => void
  onClose: () => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const markup = useMarkupCanvas(src, canvas)
  const [saving, setSaving] = useState(false)

  const done = () => {
    const node = canvas.current
    if (markup.marks.length === 0 || node === null) {
      onClose()
      return
    }
    setSaving(true)
    canvasPng(node)
      .then(onDone)
      .catch((e: unknown) => {
        setSaving(false)
        toast.error('The marked-up image was not saved', { description: errorText(e) })
      })
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      markup.undo()
    }
  }

  return (
    <MarkupShell
      name={name}
      doneHint="Replace the attachment with the marked-up image"
      doneDisabled={saving || markup.image === null}
      onDone={done}
      onClose={onClose}
      onKeyDown={onKeyDown}
    >
      <Toolbar markup={markup} />
      <Surface markup={markup} canvas={canvas} name={name} />
    </MarkupShell>
  )
}
