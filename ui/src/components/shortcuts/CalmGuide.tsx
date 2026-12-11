import type { ReactNode } from 'react'
import { Legend } from '@/components/shortcuts/Legend'
import { takeGuideReturnFocus } from '@/components/shortcuts/guide-store'
import { CALM_KBD } from '@/components/ui/calm-overlay'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

interface Row {
  keys: string
  action: string
}

interface Group {
  heading: string
  rows: readonly Row[]
}

const KEY = cn(CALM_KBD, 'calm:bg-background calm:text-muted-foreground')

/** A chord such as Ctrl+Shift+L as one cap per key; a comma separates chords that do the same. */
function Keys({ keys }: { keys: string }) {
  const chords = keys.split(', ')
  return (
    <span className="flex flex-wrap items-center justify-end gap-1">
      {chords.map((chord, index) => (
        <span key={chord} className="flex items-center gap-1">
          {index > 0 && <span className="text-xs text-muted-foreground">or</span>}
          {chord.split(/\+(?=.)/).map((key) => (
            <kbd key={key} className={KEY}>
              {key}
            </kbd>
          ))}
        </span>
      ))}
    </span>
  )
}

/** One group of keys: each row says what it does, with its keys at the row's end. */
function GroupRows({ group }: { group: Group }) {
  return (
    <section aria-label={group.heading} className="break-inside-avoid pb-4">
      <h3 className="mb-1 text-xs font-medium text-muted-foreground">{group.heading}</h3>
      <dl>
        {group.rows.map((row) => (
          <div
            key={`${row.keys} ${row.action}`}
            className="flex min-h-9 flex-row-reverse items-center justify-between gap-3 border-b border-border/70 py-1.5"
          >
            <dt className="shrink-0">
              <Keys keys={row.keys} />
            </dt>
            <dd className="min-w-0">{row.action}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** The guide in the Calm layout: touch gestures, then the keys in two columns, then the legend. */
export function CalmGuideList({ groups, touch }: { groups: readonly Group[]; touch: boolean }) {
  return (
    <div className="flex flex-col gap-1 font-sans text-sm">
      {touch && (
        <GroupRows
          group={{
            heading: 'Touch',
            rows: [{ keys: 'Long press', action: 'Explains a button, mark or cut-off name' }],
          }}
        />
      )}
      <div className="gap-8 md:columns-2">
        {groups.map((group) => (
          <GroupRows key={group.heading} group={group} />
        ))}
      </div>
      <div className="flex flex-col gap-3 text-xs">
        <Legend />
      </div>
    </div>
  )
}

/** The guide as a Calm dialog on a desktop, since the Calm frame has no rail to open it beside. */
export function CalmGuideDialog({
  open,
  title,
  onOpenChange,
  children,
}: {
  open: boolean
  title: string
  onOpenChange: (open: boolean) => void
  children: ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[85dvh] flex-col gap-3 sm:max-w-3xl"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          takeGuideReturnFocus()?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="-mx-4 min-h-0 overflow-y-auto px-4">{children}</div>
      </DialogContent>
    </Dialog>
  )
}
