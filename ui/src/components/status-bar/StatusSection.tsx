import { useRef } from 'react'
import { Item } from '@/components/status-bar/StatusBar'
import { StatusMark, StatusPopover } from '@/components/status-bar/StatusList'
import { UsageRow } from '@/components/status-bar/UsageRow'
import { flaggedTone, useHealthToneMap } from '@/components/status-bar/health-tones'
import { useListedItems, useStatusItems, type StatusItem } from '@/components/status-bar/items'
import { useStatusFold } from '@/components/status-bar/useStatusFold'
import { cn } from '@/lib/utils'

/** Two quiet lines at the sidebar's foot, one health mark in its rail, a block under More. */
type SectionShape = 'lines' | 'rail' | 'block'

const BOX = 'flex h-6 shrink-0 items-stretch empty:hidden pointer-coarse:h-11'

/** One item's box on its line; it hides while the item waits in the Status list. */
function FoldBox({ item, folded }: { item: StatusItem; folded: boolean }) {
  const View = item.view
  return (
    <div data-fold-key={item.key} hidden={folded} className={BOX}>
      <Item name={item.name}>
        <View />
      </Item>
    </div>
  )
}

/** Items with a place of their own: Away is a tool, and the open sidebar gives the plan a row. */
const OWN_PLACE: Record<SectionShape, ReadonlySet<string>> = {
  lines: new Set(['away', 'account']),
  rail: new Set(['away']),
  block: new Set(['away']),
}

/** Their rows stay in the Status list, which holds Away's mode and every account's details. */
const ALWAYS_LISTED: ReadonlySet<string> = OWN_PLACE.lines

const LINE: Record<SectionShape, string> = {
  lines: 'flex min-w-0 items-stretch',
  rail: 'flex justify-center',
  block: 'flex flex-wrap items-stretch',
}

/**
 * Every status item the sky leaves out, in the sidebar under its tools: Update and mods' items on
 * one line, then the health mark and any health item that raises an alarm, then the plan usage
 * row. An empty first line takes no room. What a line has no room for folds into the Status list
 * behind the mark, which counts it; the rail keeps the mark and a usage ring, and every item
 * waits in the list. More's block keeps the plan's item on its line instead of the row.
 */
export function StatusSection({ shape }: { shape: SectionShape }) {
  const tones = useHealthToneMap()
  const listed = useListedItems()
  const flagged = useStatusItems('health').filter((item) => flaggedTone(tones[item.key]))
  const work = useRef<HTMLDivElement>(null)
  const health = useRef<HTMLDivElement>(null)
  const top = useStatusFold(work, shape === 'lines')
  const bottom = useStatusFold(health, shape === 'lines')
  const rail = shape === 'rail'
  const folded = (key: string) => rail || top.folded.has(key) || bottom.folded.has(key)
  const box = (item: StatusItem) => <FoldBox key={item.key} item={item} folded={folded(item.key)} />
  const own = OWN_PLACE[shape]
  const inList = (item: StatusItem) => rail || ALWAYS_LISTED.has(item.key) || folded(item.key)
  return (
    <section
      aria-label="Status"
      data-slot="status-section"
      data-shape={shape}
      className={cn('text-xs', rail ? 'pb-2' : 'px-2 pb-1.5', shape === 'block' && 'pt-1.5')}
    >
      <div ref={work} role="group" aria-label="Work" hidden={rail} className={LINE[shape]}>
        {listed.filter((item) => !own.has(item.key) && item.slot === 'work').map(box)}
      </div>
      <div ref={health} className={LINE[shape]}>
        <div role="group" aria-label="Health" className={shape === 'block' ? 'contents' : 'flex min-w-0 items-stretch'}>
          {shape === 'block' ? (
            <StatusMark />
          ) : (
            <StatusPopover rail={rail} items={listed.filter(inList)} more={top.count + bottom.count} />
          )}
          {flagged.map(box)}
        </div>
        {listed.filter((item) => !own.has(item.key) && item.slot !== 'work').map(box)}
      </div>
      {shape !== 'block' && <UsageRow shape={rail ? 'ring' : 'row'} />}
    </section>
  )
}
