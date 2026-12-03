import type { ModKit } from '@seti/mod-api'
import { ArrowLeft, KeyRound, ListPlus, Save } from 'lucide-react'
import { useState } from 'react'
import { CommandField } from './RunbookMarks.js'
import type { RunbookScan } from './runbook-client.js'
import { tagsOf, type RunbookDraft, type RunbookEntry } from './runbook-entries.js'
import { useFocusOnShow } from './runbook-focus.js'
import { commandsInLines } from './runbook-parse.js'

interface FormProps {
  kit: ModKit
  /** The entry being edited, or null for a new one. */
  entry: RunbookEntry | null
  scan: (command: string) => Promise<RunbookScan>
  onBack: () => void
  /** Saves one entry, or several when a block of lines becomes one entry each. */
  onSave: (drafts: RunbookDraft[]) => Promise<void>
}

/** What the secret scan found in the text being saved, until the user picks what to do. */
type Warning = { kinds: string; replaced: string } | null

const lineCount = (text: string) => text.split('\n').filter((line) => line.trim() !== '').length

/** The fields of one entry; a block of lines may become one entry each, and secrets are flagged. */
export function RunbookForm({ kit, entry, scan, onBack, onSave }: FormProps) {
  const [title, setTitle] = useState(entry?.title ?? '')
  const [command, setCommand] = useState(entry?.command ?? '')
  const [tags, setTags] = useState(entry?.tags.join(', ') ?? '')
  const [eachLine, setEachLine] = useState(false)
  const [warning, setWarning] = useState<Warning>(null)
  const [busy, setBusy] = useState(false)
  const field = useFocusOnShow<HTMLDivElement>()
  const several = entry === null && lineCount(command) > 1
  const split = several && eachLine

  const drafts = (): RunbookDraft[] =>
    split
      ? commandsInLines(command).map((draft) => ({ ...draft, tags: [...new Set([...draft.tags, ...tagsOf(tags)])] }))
      : [{ title, command, tags: tagsOf(tags) }]

  const save = async (checked: boolean) => {
    setBusy(true)
    try {
      if (!checked) {
        const found = await scan(command)
        if (found.found.length > 0) {
          setWarning({ kinds: [...new Set(found.found.map((f) => f.kind))].join(', '), replaced: found.replaced })
          return
        }
      }
      await onSave(drafts())
    } catch (e) {
      kit.fail('The runbook did not save', kit.errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      aria-label={entry === null ? 'New runbook entry' : 'Edit runbook entry'}
      className="flex min-h-0 flex-col gap-2 overflow-y-auto p-3"
      onSubmit={(e) => {
        e.preventDefault()
        void save(false)
      }}
    >
      <CommandField
        kit={kit}
        aria-label="Command"
        boxRef={field}
        placeholder={'oc get pods -n <namespace>\n\nUse <name> or {{name}} for a part you fill in each time.'}
        spellCheck={false}
        rows={5}
        value={command}
        onChange={(e) => {
          setCommand(e.target.value)
          setWarning(null)
        }}
      />
      {!split && (
        <kit.Input
          aria-label="Title"
          placeholder="Title (optional)"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value)
          }}
        />
      )}
      <kit.Input
        aria-label="Tags"
        placeholder="Tags, such as prod, pods"
        value={tags}
        onChange={(e) => {
          setTags(e.target.value)
        }}
      />
      {several && (
        <kit.ToggleButton
          pressed={eachLine}
          onPressedChange={setEachLine}
          icon={<ListPlus />}
          label="Each line"
          hint="Add each line as its own entry; a line starting with # names the command under it"
        />
      )}
      {warning !== null && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs">
          <KeyRound aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1">Looks like a secret ({warning.kinds}). A runbook is not a safe.</span>
          <kit.Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              setCommand(warning.replaced)
              setWarning(null)
            }}
          >
            Use &lt;token&gt;
          </kit.Button>
          <kit.Button type="button" variant="ghost" size="xs" disabled={busy} onClick={() => void save(true)}>
            Save anyway
          </kit.Button>
        </div>
      )}
      <div className="flex items-center justify-end gap-2">
        <kit.Button type="button" variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft />
          Back
        </kit.Button>
        <kit.Button type="submit" size="sm" disabled={busy || command.trim() === ''}>
          <Save />
          {split ? `Add ${String(commandsInLines(command).length)}` : 'Save'}
        </kit.Button>
      </div>
    </form>
  )
}
