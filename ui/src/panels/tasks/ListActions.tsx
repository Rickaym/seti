import { Archive, Ellipsis, Import, ListX } from 'lucide-react'
import type { ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { chordAria, chordLabel, CHORDS } from '@/components/shortcuts/chords'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useNarrow } from '@/hooks/useMedia'
import { cn } from '@/lib/utils'
import { setListView, useListView } from './list-view'

const MENU_HINT = 'Archive agents, archived agents and import'

const PARTS = {
  dropdown: { Check: DropdownMenuCheckboxItem, Item: DropdownMenuItem, Shortcut: DropdownMenuShortcut },
  context: { Check: ContextMenuCheckboxItem, Item: ContextMenuItem, Shortcut: ContextMenuShortcut },
}

/** The agent list's rarer actions as menu items, for the classic header menu or a group heading. */
export function ListActionItems({ kind }: { kind: keyof typeof PARTS }) {
  const view = useListView()
  const { Check, Item, Shortcut } = PARTS[kind]
  return (
    <>
      <Check
        checked={view.archiving}
        onCheckedChange={(on) => {
          setListView({ archiving: on })
        }}
      >
        <ListX />
        Archive agents
      </Check>
      <Check
        checked={view.archived}
        onCheckedChange={(on) => {
          setListView({ archived: on })
        }}
      >
        <Archive />
        Archived
      </Check>
      <Item
        aria-label="Import sessions"
        aria-keyshortcuts={chordAria(CHORDS.importSessions)}
        onSelect={() => {
          setListView({ importing: true })
        }}
      >
        <Import />
        Import
        <Shortcut>{chordLabel(CHORDS.importSessions)}</Shortcut>
      </Item>
    </>
  )
}

/** The heading's More button, seen while a pointer is over the heading or focus is in it. */
function HeadingMore() {
  return (
    <DropdownMenu modal={false}>
      <Hint text={MENU_HINT}>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="List actions"
            className={cn(
              'shrink-0 rounded-md text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100',
              'group-hover/heading:opacity-100 group-focus-within/heading:opacity-100 data-[state=open]:opacity-100',
              'pointer-coarse:size-10 pointer-coarse:opacity-100',
            )}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="end">
        <ListActionItems kind="dropdown" />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A sidebar group heading that holds the list's actions: right-click or its More button. */
export function HeadingActions({ className, children }: { className?: string; children: ReactNode }) {
  const narrow = useNarrow()
  if (narrow) {
    return <div className={cn('flex items-center gap-1', className)}>{children}</div>
  }
  return (
    <ContextMenu modal={false}>
      <ContextMenuTrigger asChild>
        <div data-list-heading="" className={cn('group/heading flex items-center gap-1', className)}>
          {children}
          <HeadingMore />
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ListActionItems kind="context" />
      </ContextMenuContent>
    </ContextMenu>
  )
}
