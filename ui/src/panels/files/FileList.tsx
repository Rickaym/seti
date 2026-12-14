import type { FileEntry, FileRoot } from '@seti/shared'
import { Link } from 'lucide-react'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu'
import { copyText } from '@/lib/copy'
import { relativeTime } from '@/lib/time'
import { FILE_ICONS, fileLook } from '@/panels/files/file-icon'
import { bytesLabel } from '@/panels/resources/format'

/** An entry of a folder, or of the recent list with the root it came from. */
export interface ListedEntry extends FileEntry {
  root: string
}

interface FileListProps {
  entries: readonly ListedEntry[]
  roots: readonly FileRoot[]
  /** Show each entry's root and folder, as the recent list does. */
  showWhere: boolean
  empty: string
  onOpen: (entry: ListedEntry) => void
  /** The deep link that opens an entry, which its menu copies. */
  linkOf: (entry: ListedEntry) => string
}

export function FileList({ entries, roots, showWhere, empty, onOpen, linkOf }: FileListProps) {
  if (entries.length === 0) {
    return <p className="p-4 text-sm text-muted-foreground">{empty}</p>
  }
  const labelOf = (id: string) => roots.find((root) => root.id === id)?.label ?? id
  return (
    <ul className="min-h-0 flex-1 overflow-y-auto" aria-label="Files">
      {entries.map((entry) => {
        const Icon = FILE_ICONS[fileLook(entry.name, entry.type)]
        const folder = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/')) : ''
        return (
          <li key={`${entry.root}:${entry.path}`}>
            <ContextMenu>
              <ContextMenuTrigger asChild>
                <button
                  type="button"
                  className="flex h-8 w-full items-center gap-2 border-b border-border px-3 text-left hover:bg-accent max-md:h-auto max-md:py-1.5 pointer-coarse:min-h-11"
                  onClick={() => {
                    onOpen(entry)
                  }}
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-1 items-baseline gap-2 max-md:flex-col max-md:gap-0">
                    <span className="max-w-full shrink-0 truncate text-ui md:max-w-[70%]">{entry.name}</span>
                    {showWhere && (
                      <span className="max-w-full min-w-0 truncate text-meta text-muted-foreground">
                        {[labelOf(entry.root), folder].filter((part) => part !== '').join(' / ')}
                      </span>
                    )}
                  </span>
                  {entry.type === 'file' && (
                    <span className="shrink-0 text-meta text-muted-foreground tabular-nums">
                      {bytesLabel(entry.size)}
                    </span>
                  )}
                  <span className="w-16 shrink-0 text-right text-meta text-muted-foreground tabular-nums">
                    {relativeTime(entry.mtime)}
                  </span>
                </button>
              </ContextMenuTrigger>
              <ContextMenuContent>
                <ContextMenuItem
                  onSelect={() => {
                    void copyText(linkOf(entry), 'Link')
                  }}
                >
                  <Link />
                  Copy link
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          </li>
        )
      })}
    </ul>
  )
}
