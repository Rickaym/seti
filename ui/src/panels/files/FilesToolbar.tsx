import { FILES_TREE_ROOT, type FileRoot, type FileSort } from '@seti/shared'
import { ArrowDownAZ, Eye, FileCog, RefreshCw, Search, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { OptionSelect } from '@/components/OptionSelect'
import { ToggleButton } from '@/components/ToggleButton'
import { FIND_SHORTCUT } from '@/components/shortcuts/find'
import { Button } from '@/components/ui/button'
import { mayLeave } from '@/lib/leave-guard'
import { RECENT } from '@/panels/files/BrowseBody'

/** Closes Files once any unsaved edit is kept or let go; nothing where the frame closes it. */
export function CloseFiles({ onClose }: { onClose: (() => void) | undefined }) {
  if (onClose === undefined) {
    return null
  }
  return (
    <Hint text="Close Files">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Close Files"
        className="ml-auto"
        onClick={() => {
          void mayLeave().then((ok) => {
            if (ok) {
              onClose()
            }
          })
        }}
      >
        <X />
      </Button>
    </Hint>
  )
}

/** How the list is shown: which files, in what order, and which hidden ones. */
interface ListView {
  sort: FileSort
  dotfiles: boolean
  setiFiles: boolean
  setSort: (sort: FileSort) => void
  setDotfiles: (dotfiles: boolean) => void
  setSetiFiles: (setiFiles: boolean) => void
}

interface FilesToolbarProps {
  roots: readonly FileRoot[]
  root: string
  view: ListView
  searching: boolean
  /** New file, where the folder shown takes one. */
  newFile: ReactNode
  onRoot: (root: string) => void
  onSearch: (open: boolean) => void
  onRefresh: () => void
  onClose: (() => void) | undefined
}

/** The list's own bar: the place it shows, search, order, hidden files, refresh and close. */
export function FilesToolbar(props: FilesToolbarProps) {
  const { roots, root, view, searching, newFile, onRoot, onSearch, onRefresh, onClose } = props
  const { sort, dotfiles, setiFiles } = view
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-3 py-2">
      <OptionSelect
        size="sm"
        label="Root"
        value={root}
        choices={[
          { value: RECENT, label: 'Recent' },
          ...roots.map((entry) => ({ value: entry.id, label: entry.label, disabled: !entry.exists })),
          { value: FILES_TREE_ROOT, label: 'Tree' },
        ]}
        onChange={onRoot}
        className="max-w-48 min-w-28 max-md:max-w-none max-md:basis-full"
      />
      <ToggleButton
        pressed={searching}
        onPressedChange={onSearch}
        icon={Search}
        label="Search files"
        iconOnly
        hint={searching ? 'Close the search (Esc)' : `Search names and text (${FIND_SHORTCUT})`}
      />
      <ToggleButton
        pressed={sort === 'name'}
        onPressedChange={(named) => {
          view.setSort(named ? 'name' : 'recent')
        }}
        icon={ArrowDownAZ}
        label="By name"
        iconOnly
        hint={sort === 'name' ? 'Sorted by name; click to sort by recent change' : 'Sort by name, not recent change'}
      />
      <ToggleButton
        pressed={dotfiles}
        onPressedChange={view.setDotfiles}
        icon={Eye}
        label="Dot files"
        iconOnly
        hint={dotfiles ? 'Showing dot files; hidden paths stay hidden' : 'Show dot files such as .env'}
      />
      <ToggleButton
        pressed={setiFiles}
        onPressedChange={view.setSetiFiles}
        icon={FileCog}
        label="Seti files"
        iconOnly
        hint={setiFiles ? 'Showing files Seti writes, such as members.md' : 'Show files Seti writes, such as task.md'}
      />
      {newFile}
      <Hint text="Refresh">
        <Button variant="outline" size="icon-sm" aria-label="Refresh" onClick={onRefresh}>
          <RefreshCw />
        </Button>
      </Hint>
      <CloseFiles onClose={onClose} />
    </div>
  )
}
