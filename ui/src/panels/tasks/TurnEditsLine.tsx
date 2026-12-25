import { editedFiles, type EditedFile, type TurnEdits } from '@seti/shared'
import { FileDiff, FilePen } from 'lucide-react'
import { useContext, useState, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { Reveal } from '@/components/motion/Reveal'
import { Button } from '@/components/ui/button'
import { DOT } from '@/lib/session-labels'
import { splitOutcome, turnEndText, type TurnEndParts } from '@/lib/turn-end'
import { cn } from '@/lib/utils'
import { ChangeCounts } from '@/panels/diff/ChangeCounts'
import { CALM_ROW } from '@/panels/tasks/calm-classes'
import { DiffOpenerContext, shownPaths } from '@/panels/tasks/turn-edits'

const MARK: Record<EditedFile['status'], { letter: string; word: string; tone: string }> = {
  created: { letter: 'A', word: 'created', tone: 'text-diff-add' },
  edited: { letter: 'M', word: 'edited', tone: 'text-muted-foreground' },
  deleted: { letter: 'D', word: 'deleted', tone: 'text-diff-del' },
}

const ROW = 'flex min-h-7 items-center gap-2 py-1 pointer-coarse:min-h-11'

function FileRow({ file, shown, open }: { file: EditedFile; shown: string; open: (() => void) | null }) {
  const mark = MARK[file.status]
  const body = (
    <>
      <span aria-hidden className={cn('w-3 shrink-0 font-mono text-meta font-semibold', mark.tone)}>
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
          <div className={cn(ROW, CALM_ROW, 'hover:bg-transparent')}>{body}</div>
        ) : (
          <button
            type="button"
            aria-label={`${shown}, ${mark.word}`}
            className={cn(ROW, CALM_ROW, 'focus-ring-inset text-left')}
            onClick={open}
          >
            {body}
          </button>
        )}
      </Hint>
    </li>
  )
}

/** The outcome's lead stays whole; the rest cuts from its end, dropping cost, then time. */
function TurnFacts({ end }: { end: TurnEndParts }) {
  const [lead, reason] = end.outcome === null ? [null, ''] : splitOutcome(end.outcome)
  const tone = cn(end.failed && 'text-destructive')
  return (
    <span className="-ml-1 flex min-w-0 grow">
      {lead !== null && (
        <span className="min-w-0 truncate">
          {DOT}
          <span className={tone}>{lead}</span>
        </span>
      )}
      <span className="w-0 min-w-0 grow truncate">
        <span className={tone}>{reason}</span>
        {DOT}
        {end.steps}
        <span className="@max-xs/turn:hidden">
          {DOT}
          {end.duration}
        </span>
        {end.cost.length > 0 && <span className="@max-md/turn:hidden">{DOT + end.cost.join(DOT)}</span>}
      </span>
    </span>
  )
}

/** The end of a turn that edited files: its edits and facts, opening the files or the Diff tab. */
export function TurnEditsLine({ edits, end, action }: { edits: TurnEdits; end: TurnEndParts; action: ReactNode }) {
  const openDiff = useContext(DiffOpenerContext)
  const [expanded, setExpanded] = useState(false)
  const label = editedFiles(edits.files.length)
  const shown = shownPaths(edits.files)
  return (
    <div data-testid="turn-edits" className="text-muted-foreground text-ui">
      <div className={cn('@container/turn flex items-center', CALM_ROW)}>
        <Hint slow text={turnEndText(end)}>
          <button
            type="button"
            aria-expanded={expanded}
            className={cn(ROW, 'min-w-0 flex-1 text-left px-0')}
            onClick={() => {
              setExpanded(!expanded)
            }}
          >
            <FilePen aria-hidden data-edits-mark="" className="size-3.5 shrink-0 text-muted-foreground/70" />
            <span className="min-w-0 truncate">{label}</span>
            <ChangeCounts added={edits.added} removed={edits.removed} className="text-ui whitespace-nowrap" />
            <TurnFacts end={end} />
          </button>
        </Hint>
        {action}
        {openDiff !== null && (
          <Hint text="Open the Diff tab">
            <Button
              variant="ghost"
              size="xs"
              className="shrink-0 rounded-md text-muted-foreground pointer-coarse:h-11 pointer-coarse:min-w-11"
              onClick={() => {
                openDiff(null)
              }}
            >
              <FileDiff />
              <span className="@max-md/turn:sr-only">Diff</span>
            </Button>
          </Hint>
        )}
      </div>
      <Reveal open={expanded}>
        <ul aria-label="Edited files" className="pl-6">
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
      </Reveal>
    </div>
  )
}
