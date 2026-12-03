import type { ModKit } from '@seti/mod-api'
import { ArrowLeft, ClipboardPaste } from 'lucide-react'
import { useState } from 'react'
import { MarkedCommand } from './RunbookMarks.js'
import { commandParts, fillPlaceholders, placeholders, secretName } from './runbook-blanks.js'
import type { RunbookEntry } from './runbook-entries.js'
import { useFocusOnShow } from './runbook-focus.js'

interface FillProps {
  kit: ModKit
  entry: RunbookEntry
  initial: Readonly<Record<string, string>>
  /** Pastes, or copies when no terminal is open. */
  pasteLabel: string
  onBack: () => void
  onPaste: (text: string, values: Record<string, string>) => void
}

/** A field for each blank of the entry, with the command as it will paste; Enter pastes it. */
export function RunbookFill({ kit, entry, initial, pasteLabel, onBack, onPaste }: FillProps) {
  const names = placeholders(entry.command)
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(names.map((name) => [name, initial[name] ?? ''])),
  )
  const filled = fillPlaceholders(entry.command, values)
  const form = useFocusOnShow<HTMLFormElement>()
  return (
    <form
      ref={form}
      aria-label={`Fill in ${entry.title === '' ? 'the command' : entry.title}`}
      className="flex min-h-0 flex-col gap-3 p-3"
      onSubmit={(e) => {
        e.preventDefault()
        onPaste(filled, values)
      }}
    >
      <pre className="max-h-40 overflow-auto rounded-md bg-muted px-2 py-1.5 font-mono text-xs break-all whitespace-pre-wrap">
        <MarkedCommand parts={commandParts(entry.command)} values={values} />
      </pre>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
        {names.map((name) => (
          <label key={name} className="contents">
            <span className="font-mono text-xs text-muted-foreground">{name}</span>
            <kit.Input
              autoComplete="off"
              spellCheck={false}
              type={secretName(name) ? 'password' : 'text'}
              value={values[name] ?? ''}
              onChange={(e) => {
                setValues((current) => ({ ...current, [name]: e.target.value }))
              }}
            />
          </label>
        ))}
      </div>
      <div className="flex items-center justify-end gap-2">
        <kit.Button type="button" variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft />
          Back
        </kit.Button>
        <kit.Button type="submit" size="sm">
          <ClipboardPaste />
          {pasteLabel}
        </kit.Button>
      </div>
    </form>
  )
}
