import { useId, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { NeedsYouCount } from '@/components/NeedsYouCount'
import { SectionCount } from '@/components/SectionCount'
import { chordAria, chordLabel, sectionChord } from '@/components/shortcuts/chords'
import { navigate } from '@/lib/route'
import { useSectionBadge, type SidebarItem } from '@/lib/sections'
import { cn } from '@/lib/utils'

interface SectionRowProps {
  item: SidebarItem
  current: boolean
  rail: boolean
  /** The rail icon's accessible name when it says more than the label, such as the EA's state. */
  name?: string | undefined
  /** What the row shows at its end, such as the EA's state, before any count. */
  end?: ReactNode
  /** A mark on the rail's icon, such as the EA's state shape. */
  railMark?: ReactNode
  /** More about the section for the tooltip, such as what the EA is doing. */
  detail?: string | undefined
  className?: string
}

const ROW = {
  rail: 'size-11 justify-center',
  full: 'h-9 w-full gap-3 px-2.5',
}

interface PartsProps extends Pick<SectionRowProps, 'item' | 'rail' | 'end' | 'railMark'> {
  count: { count: number; description: string; id: string } | null
}

/** The icon with its marks on the rail; the icon, label, end and count on a full row. */
function RowParts({ item, rail, end, railMark, count }: PartsProps) {
  const Icon = item.icon
  const icon = <Icon className="size-[18px] text-muted-foreground" />
  if (rail) {
    return (
      <span className="relative">
        {icon}
        {count !== null && <SectionCount {...count} className="-top-2.5 -right-4 translate-x-0" />}
        {railMark}
      </span>
    )
  }
  return (
    <>
      {icon}
      <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
      {end}
      {count !== null && <NeedsYouCount {...count} />}
    </>
  )
}

/** A primary section as a labelled row of the sidebar, or an icon in its rail. */
export function SectionRow({ item, current, rail, name, end, railMark, detail, className }: SectionRowProps) {
  const countId = useId()
  const badge = useSectionBadge(item)
  const chord = item.digit === null ? null : sectionChord(item.digit)
  const count = badge === null ? null : { ...badge, id: countId }
  const row = (
    <button
      type="button"
      aria-label={rail ? (name ?? item.label) : undefined}
      aria-current={current ? 'page' : undefined}
      aria-keyshortcuts={chord === null ? undefined : chordAria(chord)}
      aria-describedby={count?.id}
      onClick={() => {
        navigate(item.key)
      }}
      className={cn(
        'focus-ring relative flex items-center rounded-lg text-sm text-foreground/85 transition-colors hover:bg-accent hover:text-foreground',
        rail ? ROW.rail : ROW.full,
        current && 'bg-accent font-medium text-accent-foreground',
        className,
      )}
    >
      <RowParts item={item} rail={rail} end={end} railMark={railMark} count={count} />
    </button>
  )
  const title = chord === null ? item.label : `${item.label} (${chordLabel(chord)})`
  if (!rail && detail === undefined) {
    return row
  }
  return (
    <Hint text={detail === undefined ? title : `${title}\n${detail}`} side={rail ? 'right' : 'bottom'}>
      {row}
    </Hint>
  )
}
