import { Ellipsis, Pencil } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useNarrow } from '@/hooks/useMedia'
import { ListActionItems } from '@/panels/tasks/ListActions'

/** Keeps focus off the menu's trigger after Rename, so the name field that opens keeps it. */
function useRenamePick(onRename: () => void) {
  const picked = useRef(false)
  return {
    pick: () => {
      picked.current = true
      onRename()
    },
    onCloseAutoFocus: (event: Event) => {
      if (picked.current) {
        event.preventDefault()
        picked.current = false
      }
    },
  }
}

/** A folder heading's More button: Rename, and in the sidebar the list's actions too. */
export function FolderMore({ name, onRename }: { name: string; onRename: () => void }) {
  const narrow = useNarrow()
  const rename = useRenamePick(onRename)
  return (
    <DropdownMenu modal={false}>
      <Hint text={narrow ? 'Rename the folder' : 'Rename the folder; archive agents, the archived agents and import'}>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={`Folder actions: ${name}`}
            className="relative touch-hit shrink-0 rounded-md text-muted-foreground opacity-0 transition-opacity group-hover/heading:opacity-100 group-focus-within/heading:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100"
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="end" onCloseAutoFocus={rename.onCloseAutoFocus}>
        <DropdownMenuItem onSelect={rename.pick}>
          <Pencil />
          Rename
        </DropdownMenuItem>
        {!narrow && (
          <>
            <DropdownMenuSeparator />
            <ListActionItems kind="dropdown" />
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Right-click on a folder heading in the sidebar: Rename, then the list's actions. */
export function FolderContextMenu({ onRename, children }: { onRename: () => void; children: ReactNode }) {
  const narrow = useNarrow()
  const rename = useRenamePick(onRename)
  if (narrow) {
    return <>{children}</>
  }
  return (
    <ContextMenu modal={false}>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={rename.onCloseAutoFocus}>
        <ContextMenuItem onSelect={rename.pick}>
          <Pencil />
          Rename
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ListActionItems kind="context" />
      </ContextMenuContent>
    </ContextMenu>
  )
}
