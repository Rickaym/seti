import { useMemo } from 'react'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { shownSidebarCards, sidebarCards, usePlacedViews } from '@/lib/mod-views'
import { cn } from '@/lib/utils'

/**
 * The cards enabled mods place above the EA row, at most two, by mod id. A card that renders
 * nothing is hidden, so it takes no room; in the rail each card shows its compact form, if any.
 */
export function SidebarCards({ rail }: { rail: boolean }) {
  const cards = usePlacedViews(sidebarCards)
  const shown = useMemo(() => shownSidebarCards(cards), [cards])
  return shown.map(({ key, name, view, compact }) => {
    const View = rail ? compact : view
    return (
      View !== null && (
        <div
          key={key}
          role="group"
          aria-label={name}
          data-slot="sidebar-card"
          data-compact={rail ? '' : undefined}
          className={cn(
            'empty:hidden',
            rail
              ? 'mx-auto mt-2 flex size-8 items-center justify-center'
              : 'mx-2 mt-2 min-w-0 rounded-lg bg-surface-raised px-2.5 py-2 text-ui shadow-raised',
          )}
        >
          <ErrorBoundary name={name} kind="item">
            <View />
          </ErrorBoundary>
        </div>
      )
    )
  })
}
