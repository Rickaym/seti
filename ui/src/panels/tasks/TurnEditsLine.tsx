import { editedFiles, type EditedFile, type TurnEdits } from '@seti/shared'
import { ChevronRight, FileDiff, FilePen } from 'lucide-react'
import { useContext, useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { ChangeCounts } from '@/panels/diff/ChangeCounts'
import { CALM_ROW } from '@/panels/tasks/calm-classes'
import { DiffOpenerContext, shownPaths } from '@/panels/tasks/turn-edits'

const MARK: Record<EditedFile['status'], { letter: string; word: string; tone: string }> = {
  created: { letter: 'A', word: 'created', tone: 'text-diff-add' },
  edited: { letter: 'M', word: 'edited', tone: 'text-muted-foreground' },
  deleted: { letter: 'D', word: 'deleted', tone: 'text-diff-del' },
}

const ROW = 'flex min-h-7 items-center gap-2 px-2 py-1 pointer-coarse:min-h-11'

function FileRow({ file, shown, open }: { file: EditedFile; shown: string; open: (() => void) | null }) {
  const mark = MARK[file.status]
  const body = (
    <>
      <span aria-hidden className={cn('w-3 shrink-0 font-mono text-[11px] font-semibold', mark.tone)}>
        {mark.letter}
      </span>
      <span className="min-w-0 flex-1 truncate font-mono text-xs">{shown}</span>
      <ChangeCounts added={file.added} removed={file.removed} className="text-xs" />
    </>
  )
  return (
    <li>
      <Hint slow text={file.path}>
        {open === null ? (
          <div className={cn(ROW, CALM_ROW, 'calm:hover:bg-transparent')}>{body}</div>
        ) : (
          <button
            type="button"
            aria-label={`${shown}, ${mark.word}`}
            className={cn(ROW, CALM_ROW, 'focus-ring-inset w-full text-left hover:bg-muted/60')}
            onClick={open}
          >
            {body}
          </button>
        )}
      </Hint>
    </li>
  )
}

/** A turn's edits as one quiet line: files and lines, opening their list or the Diff tab. */
export function TurnEditsLine({ edits }: { edits: TurnEdits }) {
  const openDiff = useContext(DiffOpenerContext)
  const [expanded, setExpanded] = useState(false)
  const label = editedFiles(edits.files.length)
  const shown = shownPaths(edits.files)
  return (
    <div data-testid="turn-edits" className="text-xs text-muted-foreground calm:text-[13px]">
      <div className={cn('flex items-center gap-2 hover:bg-muted/60', CALM_ROW)}>
        <button
          type="button"
          aria-expanded={expanded}
          className={cn(ROW, 'min-w-0 flex-1 text-left calm:px-0')}
          onClick={() => {
            setExpanded(!expanded)
          }}
        >
          <ChevronRight
            aria-hidden
            data-tool-chevron=""
            className={cn(
              'size-3 shrink-0 transition-transform motion-reduce:transition-none calm:text-muted-foreground/70',
              expanded && 'rotate-90',
            )}
          />
          <FilePen aria-hidden data-edits-mark="" className="size-3.5 shrink-0 calm:text-muted-foreground/70" />
          <span className="min-w-0 truncate">{label}</span>
          <ChangeCounts added={edits.added} removed={edits.removed} className="text-xs calm:text-[13px]" />
        </button>
        {openDiff !== null && (
          <Hint text="Open the Diff tab">
            <Button
              variant="ghost"
              size="xs"
              className="shrink-0 rounded-md text-muted-foreground pointer-coarse:h-11"
              onClick={() => {
                openDiff(null)
              }}
            >
              <FileDiff />
              Diff
            </Button>
          </Hint>
        )}
      </div>
      {expanded && (
        <ul aria-label="Edited files" className="pl-5 calm:pl-6">
          {edits.files.map((file, at) => (
            <FileRow
              key={file.path}
              file={file}
              shown={shown[at] ?? file.path}
              open={
                openDiff === null
                  ? null
                  : () => {
                      openDiff(file.path)
                    }
              }
            />
          ))}
        </ul>
      )}
    </div>
  )
}
