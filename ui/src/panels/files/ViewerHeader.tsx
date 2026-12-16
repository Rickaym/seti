import type { FileMeta } from '@seti/shared'
import { ArrowLeft, Copy, Download, Ellipsis, Share2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { copyText } from '@/lib/copy'
import { relativeTime } from '@/lib/time'
import { PinDropdownItem, PinToggle } from '@/panels/files/PinControls'
import { ShareButton, ShareFileDialog, type ShareTarget } from '@/panels/files/ShareDialog'
import { nameOf, type FileTarget } from '@/panels/files/files-api'
import { NARROW_HEADER_ONLY, WIDE_HEADER_ONLY } from '@/panels/files/viewer-actions'
import { bytesLabel } from '@/panels/resources/format'

/** The media type a file is served as, without its charset. */
const typeOf = (meta: FileMeta) => meta.content_type.split(';')[0] ?? meta.content_type

interface MenuProps {
  /** The file to pin from the menu, once it exists. */
  pin: { taskId: string; root: string; path: string } | null
  meta: FileMeta | null
  share: ShareTarget | null
  download: string
  /** Reads the text on screen for Copy contents, or null where the file shows no text. */
  copy: (() => string) | null
}

/** Pin, Copy contents, Download and Share in one menu, for a header too narrow to show them. */
function MoreMenu({ pin, meta, share, download, copy }: MenuProps) {
  const [sharing, setSharing] = useState(false)
  if (meta === null && copy === null) {
    return null
  }
  return (
    <>
      <DropdownMenu>
        <Hint text="Copy, download, share or pin the file">
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-sm" aria-label="File actions" className={NARROW_HEADER_ONLY}>
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent align="end">
          {pin !== null && <PinDropdownItem {...pin} />}
          {copy !== null && (
            <DropdownMenuItem onSelect={() => void copyText(copy(), 'Contents')}>
              <Copy />
              Copy contents
            </DropdownMenuItem>
          )}
          {meta !== null && (
            <DropdownMenuItem asChild>
              <a href={download} download={meta.name}>
                <Download />
                Download
              </a>
            </DropdownMenuItem>
          )}
          {share !== null && (
            <DropdownMenuItem
              onSelect={() => {
                setSharing(true)
              }}
            >
              <Share2 />
              Share
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {sharing && share !== null && (
        <ShareFileDialog
          target={share}
          onClose={() => {
            setSharing(false)
          }}
        />
      )}
    </>
  )
}

interface ViewerHeaderProps {
  taskId: string
  target: FileTarget
  meta: FileMeta | null
  creating: boolean
  download: string
  copy: (() => string) | null
  /** Receives the spot where the open file puts its own actions, such as Edit and Save. */
  actionsRef: (element: HTMLElement | null) => void
  onBack: () => void
  /** The frame's own control at the end of the bar, such as Close Files. */
  end?: ReactNode
}

/**
 * The open file's one bar: back, its name, then its actions; once the bar is narrow, Copy
 * contents, Download, Share and Pin move into one menu so the actions never take a second row.
 */
export function ViewerHeader(props: ViewerHeaderProps) {
  const { taskId, target, meta, creating, download, copy, actionsRef, onBack, end } = props
  const detail = meta === null ? null : `${bytesLabel(meta.size)}, ${typeOf(meta)}, changed ${relativeTime(meta.mtime)}`
  const share = meta === null ? null : { taskId, root: target.root, path: target.path, name: meta.name }
  const pin = meta === null || creating ? null : { taskId, root: target.root, path: target.path }
  return (
    <div
      data-testid="viewer-header"
      className="@container/viewer flex h-12 shrink-0 items-center gap-2 border-b border-border px-3 max-md:h-auto max-md:gap-1 max-md:px-1.5 max-md:py-1.5"
    >
      <Hint text="Back to the folder">
        <Button variant="ghost" size="icon-sm" aria-label="Back to the folder" onClick={onBack}>
          <ArrowLeft />
        </Button>
      </Hint>
      <div className="min-w-0 flex-1">
        <Hint slow text={target.path}>
          <div className="truncate text-sm font-medium">{nameOf(target.path)}</div>
        </Hint>
        <div className="truncate text-meta text-muted-foreground">{detail ?? (creating ? 'New file' : '')}</div>
      </div>
      <div ref={actionsRef} className="flex shrink-0 items-center gap-1.5 empty:hidden @max-md/viewer:gap-1" />
      {meta !== null && (
        <Hint text={`Download ${meta.name}`}>
          <Button variant="outline" size="icon-sm" asChild className={WIDE_HEADER_ONLY}>
            <a href={download} download={meta.name} aria-label={`Download ${meta.name}`}>
              <Download />
            </a>
          </Button>
        </Hint>
      )}
      {pin !== null && <PinToggle {...pin} className={WIDE_HEADER_ONLY} />}
      {share !== null && <ShareButton target={share} className={WIDE_HEADER_ONLY} />}
      <MoreMenu pin={pin} meta={meta} share={share} download={download} copy={copy} />
      {end}
    </div>
  )
}
