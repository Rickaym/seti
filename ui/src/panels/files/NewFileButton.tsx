import { FilePlus, FileText } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { fileViewers } from '@/panels/files/file-viewers'

/** What a new file is: plain text, or a file a viewer that saves draws, named by its extension. */
export interface NewFileKind {
  extension: string | null
}

const TEXT: NewFileKind = { extension: null }

/** New file in the open folder: text, or a kind a mod's viewer makes, such as a drawing. */
export function NewFileButton({ onPick }: { onPick: (kind: NewFileKind) => void }) {
  const viewers = useSyncExternalStore(fileViewers.subscribe, fileViewers.list).filter(
    (viewer) => viewer.saves && viewer.extensions.length > 0,
  )
  if (viewers.length === 0) {
    return (
      <Hint text="New text file in this folder">
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="New file"
          onClick={() => {
            onPick(TEXT)
          }}
        >
          <FilePlus />
        </Button>
      </Hint>
    )
  }
  return (
    <DropdownMenu modal={false}>
      <Hint text="New file in this folder">
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon-sm" aria-label="New file">
            <FilePlus />
          </Button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          onSelect={() => {
            onPick(TEXT)
          }}
        >
          <FileText />
          Text file
        </DropdownMenuItem>
        {viewers.map((viewer) => (
          <DropdownMenuItem
            key={viewer.key}
            onSelect={() => {
              onPick({ extension: viewer.extensions[0] ?? null })
            }}
          >
            <FilePlus />
            {`New ${viewer.title.toLowerCase()}`}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
