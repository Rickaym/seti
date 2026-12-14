import type { ModKit } from '@seti/mod-api'
import { ArrowLeft, Check, ListPlus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { RunbookDraft, RunbookEntry } from './runbook-entries.js'
import { commandsInPad } from './runbook-parse.js'

interface ImportProps {
  kit: ModKit
  entries: readonly RunbookEntry[]
  padText: () => Promise<string>
  onBack: () => void
  onAdd: (drafts: RunbookDraft[]) => Promise<void>
}

/** A command found in the pad, and whether the runbook has it already. */
interface Found {
  draft: RunbookDraft
  known: boolean
}

function FoundRow({ found, checked, onToggle }: { found: Found; checked: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={onToggle}
      className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none pointer-coarse:py-2.5"
    >
      <span
        aria-hidden
        className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-sm border border-border data-[on=true]:border-primary data-[on=true]:bg-primary data-[on=true]:text-primary-foreground"
        data-on={checked}
      >
        {checked && <Check className="size-3.5" />}
      </span>
      <span className="min-w-0 flex-1">
        {found.draft.title !== '' && <span className="block truncate text-sm">{found.draft.title}</span>}
        <code className="block truncate font-mono text-xs text-muted-foreground">{found.draft.command}</code>
        {found.known && <span className="text-meta text-muted-foreground">Already in the runbook</span>}
      </span>
    </button>
  )
}

/** The commands the pad holds as a checklist; the chosen ones join the runbook, the pad stays. */
export function RunbookImport({ kit, entries, padText, onBack, onAdd }: ImportProps) {
  const [found, setFound] = useState<Found[] | null>(null)
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set())
  const [busy, setBusy] = useState(false)
  const latest = useRef({ entries, kit, onBack })
  useEffect(() => {
    latest.current = { entries, kit, onBack }
  })
  useEffect(() => {
    const known = new Set(latest.current.entries.map((entry) => entry.command))
    let live = true
    padText().then(
      (text) => {
        if (!live) {
          return
        }
        const list = commandsInPad(text).map((draft) => ({ draft, known: known.has(draft.command) }))
        setFound(list)
        setChosen(new Set(list.flatMap((item, index) => (item.known ? [] : [index]))))
      },
      (e: unknown) => {
        const { kit: failing, onBack: back } = latest.current
        failing.fail('The pad did not load', failing.errorText(e))
        back()
      },
    )
    return () => {
      live = false
    }
  }, [padText])

  const add = async () => {
    setBusy(true)
    try {
      await onAdd((found ?? []).filter((_, index) => chosen.has(index)).map((item) => item.draft))
    } catch (e) {
      kit.fail('The runbook did not save', kit.errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Import from pad" className="flex min-h-0 flex-col gap-2 p-3">
      <p className="text-xs text-muted-foreground">
        {found === null && 'Reading the pad...'}
        {found?.length === 0 && 'The pad holds no lines that look like commands.'}
        {found !== null && found.length > 0 && 'Commands in your pad. The pad stays as it is.'}
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {found?.map((item, index) => (
          <FoundRow
            key={`${String(index)}:${item.draft.command}`}
            found={item}
            checked={chosen.has(index)}
            onToggle={() => {
              setChosen((current) => {
                const next = new Set(current)
                if (!next.delete(index)) {
                  next.add(index)
                }
                return next
              })
            }}
          />
        ))}
      </div>
      <div className="flex items-center justify-end gap-2">
        <kit.Button type="button" variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft />
          Back
        </kit.Button>
        <kit.Button type="button" size="sm" disabled={busy || chosen.size === 0} onClick={() => void add()}>
          <ListPlus />
          {`Add ${String(chosen.size)}`}
        </kit.Button>
      </div>
    </section>
  )
}
