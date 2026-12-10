import { Menu, X } from 'lucide-react'
import { useId } from 'react'
import { NavBottomViews } from '@/components/NavBottomViews'
import { NewsDot } from '@/components/NewsDot'
import { SectionCount } from '@/components/SectionCount'
import { ShortcutGuideOpener } from '@/components/shortcuts/ShortcutGuide'
import { ModeToggle } from '@/components/theme/mode-toggle'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { describedBy } from '@/lib/described-by'
import { useNavBottomViews, useNewsPages } from '@/lib/mod-views'
import { useSectionBadge, useSectionGroups, type SectionKey, type SidebarItem } from '@/lib/sections'
import { cn } from '@/lib/utils'
import { TerminalDrawerItem } from '@/panels/terminal/TerminalNavButton'

interface NavDrawerProps {
  active: SectionKey
  onSelect: (key: SectionKey) => void
  open: boolean
  onOpenChange: (open: boolean) => void
}

interface DrawerItemProps {
  item: SidebarItem
  current: boolean
  /** Whether the row shows the news dot, as Settings does while What's new has something. */
  dot: boolean
  onSelect: () => void
}

function DrawerItem({ item, current, dot, onSelect }: DrawerItemProps) {
  const newsId = useId()
  const countId = useId()
  const badge = useSectionBadge(item)
  const Icon = item.icon
  return (
    <button
      type="button"
      aria-current={current ? 'page' : undefined}
      aria-describedby={describedBy(dot && newsId, badge !== null && countId)}
      onClick={onSelect}
      className={cn(
        'focus-ring flex min-h-11 items-center gap-3 px-4 text-left text-sm',
        current
          ? 'bg-primary text-primary-foreground calm:bg-accent calm:text-accent-foreground'
          : 'text-foreground/80 hover:bg-accent',
      )}
    >
      <Icon className="size-[18px] shrink-0" />
      <span className="flex-1">{item.label}</span>
      {dot && <NewsDot id={newsId} className={cn(current && 'bg-primary-foreground calm:bg-primary')} />}
      {badge !== null && <SectionCount {...badge} id={countId} className="static translate-x-0" />}
    </button>
  )
}

/** The sidebar below md: a menu button in the header opens the sections as a drawer. */
export function NavDrawer({ active, onSelect, open, onOpenChange: setOpen }: NavDrawerProps) {
  const news = useNewsPages().length > 0
  const newsId = useId()
  const groups = useSectionGroups()
  const bottom = useNavBottomViews()
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="relative -ml-2 md:hidden"
        aria-label="Menu"
        aria-describedby={news ? newsId : undefined}
        aria-expanded={open}
        onClick={() => {
          setOpen(true)
        }}
      >
        <Menu />
        {news && <NewsDot id={newsId} className="absolute top-2 right-2" />}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="left"
          showCloseButton={false}
          className="w-64 gap-0 data-[side=left]:h-[var(--app-height,100dvh)]"
        >
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-border pr-2 pl-4">
            <SheetTitle className="text-sm font-semibold tracking-[0.3em]">SETI</SheetTitle>
            <SheetDescription className="sr-only">Sections</SheetDescription>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close"
              onClick={() => {
                setOpen(false)
              }}
            >
              <X />
            </Button>
          </div>
          <nav className={cn('min-h-0 overflow-y-auto py-2', !bottom && 'flex-1')} aria-label="Sections">
            {groups.map((group, index) => (
              <div
                key={group.group}
                role="group"
                aria-label={group.group}
                className={cn('flex flex-col', index > 0 && 'mt-2 border-t border-border pt-2')}
              >
                {group.items.map((item) => (
                  <DrawerItem
                    key={item.key}
                    item={item}
                    current={active === item.key}
                    dot={news && item.key === 'settings'}
                    onSelect={() => {
                      setOpen(false)
                      onSelect(item.key)
                    }}
                  />
                ))}
              </div>
            ))}
          </nav>
          <NavBottomViews layout="drawer" />
          <div className="shrink-0 border-t border-border py-2">
            <TerminalDrawerItem
              onOpen={() => {
                setOpen(false)
              }}
            />
          </div>
          <div className="flex shrink-0 items-center justify-between border-t border-border px-2 py-2">
            <ShortcutGuideOpener
              onOpen={() => {
                setOpen(false)
              }}
            />
            <ModeToggle />
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
