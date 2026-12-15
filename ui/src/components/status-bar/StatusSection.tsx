import { useRef, type ReactNode } from 'react'
import { Item } from '@/components/status-bar/StatusBar'
import { StatusPopover } from '@/components/status-bar/StatusList'
import { UsageRow } from '@/components/status-bar/UsageRow'
import { useListedItems, type StatusItem } from '@/components/status-bar/items'
import { useStatusFold } from '@/components/status-bar/useStatusFold'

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

/** Away is a tool everywhere, so its row stays in the Status list with its mode. */
const AWAY = 'away'

/** The sidebar gives the plan its usage row, so its row too stays in the Status list. */
const ALWAYS_LISTED: ReadonlySet<string> = new Set([AWAY, 'account'])

/**
 * The sidebar's foot: its cards, EA row and tools, then the Status section under them, which is
 * Update and mods' items on one line, taking no room when empty, then the plan usage row. What
 * the line has no room for folds into the Status list. The rail has no section: its Tools menu
 * holds the line and the plan (RailStatus), and every item waits in the list. Health keeps no
 * line: the Status tool opens the list while something wants a look, and the palette's Status
 * command opens it any time.
 */
export function SidebarStatus({ rail, children }: { rail: boolean; children: ReactNode }) {
  const listed = useListedItems()
  const work = useRef<HTMLDivElement>(null)
  const fold = useStatusFold(work, !rail)
  const folded = (key: string) => rail || fold.has(key)
  const inList = (item: StatusItem) => ALWAYS_LISTED.has(item.key) || folded(item.key)
  return (
    <StatusPopover rail={rail} items={listed.filter(inList)}>
      <div className="shrink-0 border-t border-border">
        {children}
        {!rail && (
          <section aria-label="Status" data-slot="status-section" data-shape="lines" className="px-2 pb-1.5 text-xs">
            <div ref={work} role="group" aria-label="Work" className="flex min-w-0 items-stretch">
              {listed
                .filter((item) => !ALWAYS_LISTED.has(item.key))
                .map((item) => (
                  <FoldBox key={item.key} item={item} folded={folded(item.key)} />
                ))}
            </div>
            <UsageRow />
          </section>
        )}
      </div>
    </StatusPopover>
  )
}

/** The rail's Tools menu under its tools: Update and mods' items, wrapping, then the plan. */
export function RailStatus() {
  const listed = useListedItems().filter((item) => !ALWAYS_LISTED.has(item.key))
  return (
    <section aria-label="Status" data-slot="status-section" data-shape="menu" className="text-xs">
      <div role="group" aria-label="Work" className="flex flex-wrap items-stretch empty:hidden">
        {listed.map((item) => (
          <FoldBox key={item.key} item={item} folded={false} />
        ))}
      </div>
      <UsageRow />
    </section>
  )
}

/** More's block under the tiles: Update, mods' items and the plan, wrapping onto more lines. */
export function StatusBlock() {
  const listed = useListedItems().filter((item) => item.key !== AWAY)
  return (
    <section
      aria-label="Status"
      data-slot="status-section"
      data-shape="block"
      className="flex flex-wrap items-stretch px-2 py-1.5 text-xs empty:hidden"
    >
      {listed.map((item) => (
        <FoldBox key={item.key} item={item} folded={false} />
      ))}
    </section>
  )
}
