import { TriangleAlert } from 'lucide-react'
import { CountBadge } from '@/components/CountBadge'
import { Hint } from '@/components/Hint'
import { ICON_CORNER } from '@/components/SectionCount'
import { alertWords, useStatusAlert, type StatusAlert } from '@/components/status-bar/status-alert'
import { setStatusListOpen } from '@/components/status-bar/status-list'
import { failedTone } from '@/components/status-bar/tone'
import { PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import type { GridShape } from './Tool'
import { labelled, TOOL_CELL } from './tool-cell'

/** A failure takes the failure colour, a warning the warning colour, a lost link stays muted. */
function toneClass(alert: StatusAlert): string {
  if (alert.kind === 'link') {
    return 'text-muted-foreground hover:text-foreground'
  }
  return failedTone(alert.tone) ? 'text-destructive' : 'text-warning-text'
}

const openList = () => {
  setStatusListOpen(true)
}

/**
 * The tools' Status button, shown only while something wants a look: a caution sign with the
 * count of health items that warn or fail, or the lost link's sign while the server is silent.
 * It opens the Status list: the sidebar's popover, or the Status sheet from More's tiles.
 */
export function StatusTool({ shape }: { shape: GridShape }) {
  const alert = useStatusAlert()
  if (alert === null) {
    return null
  }
  const tiles = labelled(shape)
  const words = alertWords(alert)
  const Icon = alert.kind === 'check' ? TriangleAlert : alert.icon
  const button = (
    <button
      type="button"
      aria-label={words}
      aria-haspopup="dialog"
      data-slot="status-tool"
      data-tone={alert.kind === 'check' ? alert.tone : 'muted'}
      onClick={tiles ? openList : undefined}
      className={cn(
        'focus-ring relative flex items-center transition-colors hover:bg-accent',
        TOOL_CELL[shape],
        toneClass(alert),
      )}
    >
      <span className="relative">
        <Icon aria-hidden className={tiles ? 'size-[18px]' : 'size-4'} />
        {alert.kind === 'check' && (
          <CountBadge aria-hidden className={cn(ICON_CORNER, 'bg-muted text-foreground')}>
            {alert.count}
          </CountBadge>
        )}
      </span>
      {tiles && <span>{alert.kind === 'check' ? 'To check' : alert.text}</span>}
    </button>
  )
  return (
    <Hint text={tiles ? '' : words} side={shape === 'column' ? 'right' : 'top'}>
      {tiles ? button : <PopoverTrigger asChild>{button}</PopoverTrigger>}
    </Hint>
  )
}
