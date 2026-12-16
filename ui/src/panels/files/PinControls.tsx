import type { FileEntryType } from '@seti/shared'
import { Link, Pin, PinOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { ToggleButton } from '@/components/ToggleButton'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { copyText } from '@/lib/copy'
import { cn } from '@/lib/utils'
import { pinOf, pinsFull, setPinned, useFilePins } from '@/panels/files/file-pins'
import { filesLinkUrl } from '@/panels/files/files-api'

interface PinTarget {
  taskId: string
  root: string
  path: string
}

/** Whether the file is pinned, what pinning it would say, and the change itself. */
function usePinState({ taskId, root, path }: PinTarget) {
  const pins = useFilePins(taskId)
  const pinned = pinOf(pins, { root, path }) !== undefined
  const full = !pinned && pinsFull(pins)
  let hint = pinned ? 'Unpin it from the top of Files' : 'Pin it to the top of Files'
  if (full) {
    hint = `Pinned holds ${String(pins?.max ?? 0)} files; unpin one first`
  }
  const toggle = () => {
    void setPinned(taskId, { root, path }, !pinned)
  }
  return { pinned, hint, toggle }
}

/** Shown on a row while it is hovered or focused; a pinned file's and touch screens' always. */
const ROW_ACTION = 'opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100'

/** A row's or header's Pin toggle; a pinned file shows it pressed. */
export function PinToggle({ row = false, className, ...target }: PinTarget & { row?: boolean; className?: string }) {
  const { pinned, hint, toggle } = usePinState(target)
  return (
    <ToggleButton
      pressed={pinned}
      onPressedChange={toggle}
      icon={Pin}
      label={pinned ? 'Unpin' : 'Pin'}
      hint={hint}
      iconOnly
      variant="ghost"
      size={row ? 'xs' : 'sm'}
      className={cn(
        row && 'relative shrink-0 touch-hit',
        row && !pinned && ROW_ACTION,
        row && 'pointer-coarse:opacity-100',
        className,
      )}
    />
  )
}

function PinMenuItem(target: PinTarget) {
  const { pinned, toggle } = usePinState(target)
  return (
    <ContextMenuItem onSelect={toggle}>
      {pinned ? <PinOff /> : <Pin />}
      {pinned ? 'Unpin' : 'Pin'}
    </ContextMenuItem>
  )
}

/** A row's context menu: Pin or Unpin for a file, and Copy link. */
export function RowMenu({ target, children }: { target: PinTarget & { type: FileEntryType }; children: ReactNode }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div>{children}</div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {target.type === 'file' && <PinMenuItem {...target} />}
        <ContextMenuItem
          onSelect={() => {
            void copyText(filesLinkUrl(target.taskId, target), 'Link')
          }}
        >
          <Link />
          Copy link
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** Pin or Unpin in the open file's menu of actions. */
export function PinDropdownItem(target: PinTarget) {
  const { pinned, toggle } = usePinState(target)
  return (
    <DropdownMenuItem onSelect={toggle}>
      {pinned ? <PinOff /> : <Pin />}
      {pinned ? 'Unpin' : 'Pin'}
    </DropdownMenuItem>
  )
}
