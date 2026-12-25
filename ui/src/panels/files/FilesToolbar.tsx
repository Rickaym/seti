import { FILES_TREE_ROOT, type FileRoot, type FileSort } from '@seti/shared'
import { Ellipsis, ArrowDownAZ, Eye, FileCog, RefreshCw, Search, X } from 'lucide-react'
import { useState, useContext, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { OptionSelect } from '@/components/OptionSelect'
import { ToggleButton } from '@/components/ToggleButton'
import { FIND_SHORTCUT } from '@/components/shortcuts/find'
import { Button } from '@/components/ui/button'
import { mayLeave } from '@/lib/leave-guard'
import { RECENT } from '@/panels/files/BrowseBody'
import { PanelChanges } from './panel-changes'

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
  changed: boolean
  onChanged: () => void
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
  const [more, setMore] = useState(false)
  const normal = root === RECENT ? 'Recent' : 'All'
  const selected = props.changed ? 'Changed' : normal
  const panel = useContext(PanelChanges)
  const changes = panel?.state.data?.changes

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-3 py-2">
      <div className="flex w-full items-center gap-2">
        <Hint text={searching ? 'Close the search (Esc)' : `Search names and text (${FIND_SHORTCUT})`}>
          <Button
            variant="outline"
            size="sm"
            className="min-w-0 flex-1 justify-start text-muted-foreground"
            aria-label="Search files"
            aria-pressed={searching}
            onClick={() => {
              onSearch(!searching)
            }}
          >
            <Search />
            {searching ? 'Close search' : 'Find a file...'}
          </Button>
        </Hint>
        {!props.changed && newFile}
        {!props.changed && (
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="File options"
            title="File options"
            aria-expanded={more}
            onClick={() => {
              setMore(!more)
            }}
          >
            <Ellipsis />
          </Button>
        )}
        <CloseFiles onClose={onClose} />
      </div>
      <div className="flex w-full flex-wrap items-center gap-1">
        {panel !== null && !searching && (
          <div role="group" aria-label="File views" className="flex items-center gap-1">
            {['All', 'Changed', 'Recent'].map((label) => (
              <Button
                key={label}
                size="sm"
                variant="ghost"
                className="text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
                aria-pressed={label === selected}
                onClick={() => {
                  if (label === 'Changed') {
                    props.onChanged()
                  } else {
                    onRoot(label === 'All' ? FILES_TREE_ROOT : RECENT)
                  }
                }}
              >
                {label}
                {label === 'Changed' && changes && (
                  <span className="text-meta tabular-nums">
                    {changes.files.length}
                    {changes.truncated && '+'}
                  </span>
                )}
              </Button>
            ))}
          </div>
        )}
        {!props.changed && (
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
            className="ml-auto min-w-24 max-w-48 flex-1 max-md:max-w-none max-md:basis-full"
          />
        )}
      </div>
      {!props.changed && more && <ViewOptions view={view} onRefresh={onRefresh} />}
    </div>
  )
}

function ViewOptions({ view, onRefresh }: Pick<FilesToolbarProps, 'view' | 'onRefresh'>) {
  const { sort, dotfiles, setiFiles } = view
  return (
    <>
      <ToggleButton
        pressed={sort === 'name'}
        onPressedChange={(named) => {
          view.setSort(named ? 'name' : 'recent')
        }}
        icon={ArrowDownAZ}
        label="By name"
        iconOnly={false}
        hint={sort === 'name' ? 'Sorted by name; click to sort by recent change' : 'Sort by name, not recent change'}
      />
      <ToggleButton
        pressed={dotfiles}
        onPressedChange={view.setDotfiles}
        icon={Eye}
        label="Dot files"
        iconOnly={false}
        hint={dotfiles ? 'Showing dot files; hidden paths stay hidden' : 'Show dot files such as .env'}
      />
      <ToggleButton
        pressed={setiFiles}
        onPressedChange={view.setSetiFiles}
        icon={FileCog}
        label="Seti files"
        iconOnly={false}
        hint={setiFiles ? 'Showing files Seti writes, such as members.md' : 'Show files Seti writes, such as task.md'}
      />
      <Hint text="Refresh">
        <Button variant="outline" size="icon-sm" aria-label="Refresh" onClick={onRefresh}>
          <RefreshCw />
        </Button>
      </Hint>
    </>
  )
}
