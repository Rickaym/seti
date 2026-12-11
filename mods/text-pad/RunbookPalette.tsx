import type { UiModApi } from '@seti/mod-api'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { RunbookFill } from './RunbookFill.js'
import { RunbookForm } from './RunbookForm.js'
import { RunbookImport } from './RunbookImport.js'
import { RunbookList, type ListActions } from './RunbookList.js'
import { fillPlaceholders, placeholders } from './runbook-blanks.js'
import type { RunbookClient, RunbookPaletteState } from './runbook-client.js'
import { deviceUses, forgetEntry, keepValues, lastValues, notePaste } from './runbook-device.js'
import { runbookText, type RunbookDraft, type RunbookEntry } from './runbook-entries.js'
import { rankEntries } from './runbook-rank.js'

type Mode =
  | { kind: 'list' }
  | { kind: 'fill'; entry: RunbookEntry }
  | { kind: 'form'; entry: RunbookEntry | null }
  | { kind: 'import' }

/** Entries from the last load, so the palette lists them at once while it loads again. */
let cached: RunbookEntry[] | null = null

const DESKTOP =
  'top-[12vh] flex max-h-[min(36rem,76vh)] translate-y-0 flex-col gap-0 p-0 sm:max-w-xl [&>[data-slot=dialog-header]]:px-3 [&>[data-slot=dialog-header]]:py-2 calm:overflow-hidden calm:rounded-[14px] calm:border-input calm:bg-card'
const PHONE =
  'max-md:top-auto max-md:bottom-0 max-md:left-0 max-md:max-h-[85dvh] max-md:w-full max-md:max-w-none max-md:translate-x-0 max-md:rounded-b-none max-md:pb-[env(safe-area-inset-bottom)] calm:max-md:rounded-t-[22px] calm:max-md:rounded-b-none'

function download(text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'runbook.txt'
  link.click()
  URL.revokeObjectURL(url)
}

interface BodyProps {
  api: UiModApi
  client: RunbookClient
  target: string | null
  close: () => void
}

/** How a picked command reaches the shell: pasted into the target, else copied with the reason. */
function useDeliver({ api, target, close }: Omit<BodyProps, 'client'>) {
  const { kit } = api
  const copy = useCallback(
    async (text: string, done: string) => {
      if (await kit.copy(text, 'Command', true)) {
        kit.toast(done)
      }
    },
    [kit],
  )
  const deliver = (entry: RunbookEntry, text: string) => {
    close()
    if (target === null) {
      void copy(text, 'No terminal is open, so the command is copied')
      return
    }
    const result = api.terminals.paste(target, text)
    if (result.pasted) {
      notePaste(entry.id)
      return
    }
    kit.fail('Copied, not pasted', result.message)
    void copy(text, 'Copied the command')
  }
  return { copy, deliver }
}

function PaletteBody({ api, client, target, close }: BodyProps) {
  const { kit } = api
  const [entries, setEntries] = useState<RunbookEntry[] | null>(cached)
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<Mode>({ kind: 'list' })
  const { copy, deliver } = useDeliver({ api, target, close })
  const keep = useCallback((next: RunbookEntry[]) => {
    cached = next
    setEntries(next)
  }, [])
  useEffect(() => {
    client.load().then(keep, (e: unknown) => {
      kit.fail('The runbook did not load', kit.errorText(e))
    })
  }, [client, keep, kit])
  const ranked = useMemo(() => rankEntries(entries ?? [], query, deviceUses()), [entries, query])
  const toList = useCallback(() => {
    setMode({ kind: 'list' })
  }, [])
  const save = async (drafts: RunbookDraft[], entry: RunbookEntry | null) => {
    const [draft] = drafts
    keep(entry !== null && draft !== undefined ? await client.change(entry.id, draft) : await client.add(drafts))
    toList()
  }
  const actions: ListActions = {
    pick: (entry) => {
      if (placeholders(entry.command).length > 0) {
        setMode({ kind: 'fill', entry })
      } else {
        deliver(entry, fillPlaceholders(entry.command, {}))
      }
    },
    copy: (entry) => void copy(fillPlaceholders(entry.command, {}), 'Copied the command'),
    edit: (entry) => {
      setMode({ kind: 'form', entry })
    },
    remove: (entry) => {
      client.remove(entry.id).then(
        (next) => {
          keep(next)
          forgetEntry(entry.id)
          kit.toast('Deleted the entry', {
            action: { label: 'Undo', onClick: () => void client.add([entry]).then(keep) },
          })
        },
        (e: unknown) => {
          kit.fail('The entry did not delete', kit.errorText(e))
        },
      )
    },
    create: () => {
      setMode({ kind: 'form', entry: null })
    },
    importPad: () => {
      setMode({ kind: 'import' })
    },
    exportText: () => {
      download(runbookText(entries ?? []))
    },
  }
  switch (mode.kind) {
    case 'fill':
      return (
        <RunbookFill
          kit={kit}
          entry={mode.entry}
          initial={lastValues(mode.entry.id)}
          pasteLabel={target === null ? 'Copy' : 'Paste'}
          onBack={toList}
          onPaste={(text, values) => {
            keepValues(mode.entry.id, values)
            deliver(mode.entry, text)
          }}
        />
      )
    case 'form':
      return (
        <RunbookForm
          kit={kit}
          entry={mode.entry}
          scan={client.scan}
          onBack={toList}
          onSave={async (drafts) => save(drafts, mode.entry)}
        />
      )
    case 'import':
      return (
        <RunbookImport
          kit={kit}
          entries={entries ?? []}
          padText={client.padText}
          onBack={toList}
          onAdd={async (drafts) => save(drafts, null)}
        />
      )
    case 'list':
      return (
        <RunbookList
          kit={kit}
          entries={entries}
          ranked={ranked}
          query={query}
          onQuery={setQuery}
          target={target}
          actions={actions}
        />
      )
  }
}

interface OverlayProps {
  api: UiModApi
  state: RunbookPaletteState
  client: RunbookClient
}

/** The runbook palette, drawn over the page while it is open: a sheet on a phone. */
export function RunbookOverlay({ api, state, client }: OverlayProps) {
  const { open, target } = useSyncExternalStore(state.subscribe, state.get)
  return (
    <api.kit.Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          state.close()
        }
      }}
      title="Runbook"
      className={`${DESKTOP} ${PHONE}`}
    >
      {open && (
        <PaletteBody
          api={api}
          client={client}
          target={target}
          close={() => {
            state.close()
          }}
        />
      )}
    </api.kit.Dialog>
  )
}
