import { useEffect, useRef, useState } from 'react'
import { errorText } from '@/api'
import type { LineNote } from '@/lib/line-notes'
import { LineList } from '@/panels/tasks/markup/LineList'
import { MarkupShell } from '@/panels/tasks/markup/MarkupShell'
import { NotesPanel } from '@/panels/tasks/markup/NotesPanel'
import { showLine } from '@/panels/tasks/markup/line-scroll'
import { useLineNotes } from '@/panels/tasks/markup/useLineNotes'

type Loaded = { lines: string[] } | { failed: string } | null

/** The text as an editor numbers its lines: a final line break starts no new line. */
const splitLines = (text: string) => (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n')

function useFileText(load: () => Promise<string>): Loaded {
  const [loaded, setLoaded] = useState<Loaded>(null)
  const [first] = useState(() => load)
  useEffect(() => {
    let live = true
    first()
      .then((text) => {
        if (live) {
          setLoaded({ lines: splitLines(text) })
        }
      })
      .catch((e: unknown) => {
        if (live) {
          setLoaded({ failed: errorText(e) })
        }
      })
    return () => {
      live = false
    }
  }, [first])
  return loaded
}

/** Notes on lines of a text file; Done keeps them on the attachment, the file itself unchanged. */
export function LineNotesDialog({
  name,
  load,
  notes,
  onDone,
  onClose,
}: {
  name: string
  load: () => Promise<string>
  notes: readonly LineNote[]
  onDone: (notes: LineNote[]) => void
  onClose: () => void
}) {
  const loaded = useFileText(load)
  const state = useLineNotes(notes)
  const list = useRef<HTMLDivElement>(null)

  const body = () => {
    if (loaded === null) {
      return <p className="text-muted-foreground">Opening {name}...</p>
    }
    if ('failed' in loaded) {
      return <p className="text-muted-foreground">{loaded.failed}</p>
    }
    return (
      <div className="grid min-h-0 gap-3 sm:grid-cols-[minmax(0,1fr)_18rem]">
        <LineList name={name} lines={loaded.lines} state={state} list={list} />
        <NotesPanel
          state={state}
          onJump={(line) => {
            showLine(list, line)
          }}
        />
      </div>
    )
  }

  return (
    <MarkupShell
      name={name}
      doneHint="Keep the notes; they go below the message, and the file goes unchanged"
      doneDisabled={loaded === null || 'failed' in loaded}
      onDone={() => {
        onDone(state.final())
      }}
      onClose={onClose}
      onEscapeKeyDown={(e) => {
        if (state.cancel()) {
          e.preventDefault()
        }
      }}
    >
      {body()}
    </MarkupShell>
  )
}
