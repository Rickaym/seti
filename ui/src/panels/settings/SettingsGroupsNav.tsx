import { ChevronRight } from 'lucide-react'
import { useId } from 'react'
import { NewsDot } from '@/components/NewsDot'
import { useNewsPages } from '@/lib/mod-views'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { useSettingsGroups } from './pages'

/** Compact rows in the sidebar's takeover, or labelled cards of rows on a phone. */
type GroupsShape = 'rows' | 'cards'

const GROUP: Record<GroupsShape, string> = {
  rows: '',
  cards: 'mx-3 flex flex-col divide-y divide-border overflow-hidden rounded-[1rem] border border-border bg-popover',
}

const LABEL: Record<GroupsShape, string> = {
  rows: 'px-4.5 pt-3.5 pb-1 text-[0.71875rem] font-semibold text-muted-foreground',
  cards: 'px-4.5 pt-4 pb-2 text-sm font-medium text-muted-foreground',
}

const ROW: Record<GroupsShape, string> = {
  rows: 'mx-2 min-h-7 w-[calc(100%-1rem)] gap-2.5 rounded-lg px-2.5 text-[0.8125rem]',
  cards: 'min-h-12 w-full gap-3 px-4 text-[0.9375rem]',
}

/**
 * The settings groups of the Calm layout: the sidebar's list while Settings holds it, and the
 * phone's groups under More and on the settings list. `selected` marks the page shown beside it.
 */
export function SettingsGroupsNav({
  shape,
  selected = null,
  nested = false,
  without = null,
  onPick,
}: {
  shape: GroupsShape
  selected?: string | null
  /** A page below the selected one is open, such as a credential, so its row still leads back. */
  nested?: boolean
  /** A page left out because a row beside the groups already leads there, as the EA under More. */
  without?: string | null
  /** Runs after a page is picked, as when More closes. */
  onPick?: () => void
}) {
  const news = useNewsPages()
  const newsId = useId()
  const groups = useSettingsGroups()
    .map((group) => ({ ...group, pages: group.pages.filter((page) => page.key !== without) }))
    .filter((group) => group.pages.length > 0)
  const cards = shape === 'cards'
  return (
    <nav aria-label="Settings pages" className={cn(cards ? 'pb-4' : 'pb-3')}>
      {groups.map((group) => (
        <div key={group.group} role="group" aria-label={group.group}>
          <div className={LABEL[shape]}>{group.group}</div>
          <div className={GROUP[shape]}>
            {group.pages.map((page) => {
              const Icon = page.icon
              const current = page.key === selected
              const dot = news.includes(page.key)
              return (
                <button
                  key={page.key}
                  type="button"
                  aria-current={current ? 'page' : undefined}
                  aria-describedby={dot ? newsId : undefined}
                  onClick={() => {
                    if (!current || nested) {
                      navigate('settings', page.key)
                    }
                    onPick?.()
                  }}
                  className={cn(
                    'focus-ring-inset flex items-center text-left hover:bg-accent',
                    ROW[shape],
                    current && 'bg-accent font-medium',
                  )}
                >
                  <Icon
                    className={cn(
                      'shrink-0 text-muted-foreground',
                      cards ? 'size-[18px]' : 'size-4',
                      current && 'text-foreground',
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate">{page.label}</span>
                  {dot && <NewsDot id={newsId} />}
                  {cards && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
                </button>
              )
            })}
          </div>
        </div>
      ))}
    </nav>
  )
}
