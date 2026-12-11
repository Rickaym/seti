import { defineMod, type ModViewProps, type ModWindowPlace, type UiModApi } from '@seti/mod-api'
import { NotepadText, SquareTerminal } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type Ref } from 'react'
import { PadTabsBar } from './PadTabsBar.js'
import { RunbookOverlay } from './RunbookPalette.js'
import type { PadStore } from './pad-store.js'
import { PadTabs } from './pad-tabs.js'
import { PAD_MAX } from './pad-text.js'
import { runbookClient, RunbookPaletteState } from './runbook-client.js'
import manifest from './seti-mod.json' with { type: 'json' }

/** This browser's own values; storage that throws keeps nothing, so the text stays in memory only. */
const local = {
  read: (key: string) => {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  write: (key: string, value: string | null) => {
    try {
      if (value === null) {
        localStorage.removeItem(key)
      } else {
        localStorage.setItem(key, value)
      }
    } catch {
      // A browser without storage keeps the open tab and unsaved text in memory only.
    }
  },
}

interface FieldProps {
  store: PadStore
  api: UiModApi
  fieldRef?: Ref<HTMLTextAreaElement> | undefined
}

const FIELD_CLASS =
  'field-sizing-fixed min-h-0 flex-1 resize-none border-0 px-4 py-2 text-base focus-visible:ring-inset md:text-sm dark:bg-transparent calm:bg-transparent calm:px-4.5 calm:py-3 calm:font-mono calm:leading-relaxed'

const FULL = `This pad is full at ${PAD_MAX.toLocaleString('en')} characters.`

/** One pad's text area: saves as typing pauses and on blur, and says so only when a save fails. */
function PadField({ store, api, fieldRef }: FieldProps) {
  const state = useSyncExternalStore(store.subscribe, store.get)
  const { PlainTextarea } = api.kit
  return (
    <>
      <PlainTextarea
        ref={fieldRef}
        aria-label="Pad"
        placeholder="Notes"
        value={state.text}
        readOnly={!state.ready}
        maxLength={PAD_MAX}
        spellCheck
        aria-invalid={state.failure !== null}
        className={FIELD_CLASS}
        onChange={(event) => {
          store.edit(event.target.value)
        }}
        onBlur={() => {
          void store.flush()
        }}
      />
      {state.text.length >= PAD_MAX && <p className="shrink-0 px-4 py-1 text-xs text-muted-foreground">{FULL}</p>}
      {state.failure !== null && (
        <p role="alert" className="shrink-0 px-4 py-1 text-xs text-destructive">
          Not saved, retrying: {state.failure}
        </p>
      )}
    </>
  )
}

interface PaneProps {
  tabs: PadTabs
  api: UiModApi
  touch: boolean
  fieldRef?: Ref<HTMLTextAreaElement> | undefined
}

/** The open pad's text, with a line when a limit is hit or the list did not load. */
function PadBody({ tabs, api, fieldRef }: Omit<PaneProps, 'touch'>) {
  const { active, failure, notice } = useSyncExternalStore(tabs.subscribe, tabs.get)
  return (
    <>
      {notice !== null && <p className="shrink-0 px-4 py-1 text-xs text-muted-foreground">{notice}</p>}
      {active === null ? (
        <api.kit.PlainTextarea aria-label="Pad" placeholder="Notes" readOnly value="" className={FIELD_CLASS} />
      ) : (
        <PadField key={active} store={tabs.store(active)} api={api} fieldRef={fieldRef} />
      )}
      {failure !== null && (
        <p role="alert" className="shrink-0 px-4 py-1 text-xs text-destructive">
          The pads did not load: {failure}
        </p>
      )}
    </>
  )
}

/** In the drawer the tabs are the pad's one header row, over its text. */
function PadPane({ tabs, api, touch }: Omit<PaneProps, 'fieldRef'>) {
  return (
    <>
      <PadTabsBar kit={api.kit} tabs={tabs} touch={touch} inHeader={false} />
      <PadBody tabs={tabs} api={api} />
    </>
  )
}

/** Whether the open pad's last save failed, for the dot on the rail's icon. */
function useFailed(tabs: PadTabs): boolean {
  const { active } = useSyncExternalStore(tabs.subscribe, tabs.get)
  const store = active === null ? null : tabs.store(active)
  return useSyncExternalStore(
    useCallback((listener: () => void) => store?.subscribe(listener) ?? (() => undefined), [store]),
    () => store !== null && store.get().failure !== null,
  )
}

/** On the rail, which is too narrow for text, the pad is an icon that opens it as a window. */
function RailPad({ tabs, api, place }: { tabs: PadTabs; api: UiModApi; place: ModWindowPlace }) {
  const open = useSyncExternalStore(place.subscribe, place.isOpen)
  const failed = useFailed(tabs)
  const [clicked, setClicked] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (open && clicked) {
      field.current?.focus()
    }
  }, [open, clicked])
  const close = useCallback(() => {
    place.setOpen(false)
    document.querySelector<HTMLElement>('[data-pad-toggle]')?.focus()
  }, [place])
  const { Button, Hint, FloatingWindow, cn } = api.kit
  return (
    <>
      <Hint text="Pad">
        <Button
          variant="ghost"
          aria-label="Pad"
          aria-pressed={open}
          data-pad-toggle=""
          className={cn(
            'relative size-9 p-0 calm:size-11 calm:rounded-lg',
            open
              ? 'bg-primary text-primary-foreground hover:bg-primary/90 calm:bg-accent calm:text-accent-foreground calm:hover:bg-accent'
              : 'text-foreground/70 calm:text-muted-foreground calm:hover:text-foreground',
          )}
          onClick={() => {
            setClicked(!open)
            place.setOpen(!open)
            void tabs.refresh()
          }}
        >
          <NotepadText className="size-[18px]" />
          {failed && <span aria-hidden className="absolute top-1 right-1 size-2 rounded-full bg-destructive" />}
          {open && (
            <span
              aria-hidden
              data-current-mark=""
              className="absolute inset-x-3 bottom-0.5 hidden h-0.5 rounded-full bg-foreground calm:block"
            />
          )}
        </Button>
      </Hint>
      {open && (
        <FloatingWindow
          title="Pad"
          place={place}
          onClose={close}
          header={<PadTabsBar kit={api.kit} tabs={tabs} touch={false} inHeader />}
        >
          <PadBody tabs={tabs} api={api} fieldRef={field} />
        </FloatingWindow>
      )}
    </>
  )
}

const padView = (api: UiModApi, tabs: PadTabs, place: ModWindowPlace) =>
  function Pad({ layout }: ModViewProps) {
    useEffect(() => {
      void tabs.refresh()
    }, [])
    if (layout === 'rail') {
      return <RailPad tabs={tabs} api={api} place={place} />
    }
    return <PadPane tabs={tabs} api={api} touch={layout === 'drawer'} />
  }

/** Opens the runbook palette from its chord, the palette and a terminal's bar. */
function registerRunbook(api: UiModApi, tabs: PadTabs): void {
  const palette = new RunbookPaletteState()
  const client = runbookClient(api, async () => tabs.firstText())
  api.registerCommand({
    id: 'runbook',
    icon: SquareTerminal,
    run: () => {
      palette.toggle(api.terminals.target())
    },
  })
  api.registerInputHook({
    id: 'runbook',
    overlay: function RunbookPalette() {
      return <RunbookOverlay api={api} state={palette} client={client} />
    },
  })
}

/** Pads as tabs at the bottom of the navigation, kept on the server and saved as the user types. */
export const textPadUi = defineMod({
  manifest,
  ui: (api) => {
    const tabs = new PadTabs({ request: api.request, errorText: api.kit.errorText, local })
    const refresh = () => {
      if (document.visibilityState === 'visible') {
        void tabs.refresh()
      } else {
        void tabs.flush()
      }
    }
    const flush = () => {
      void tabs.flush()
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('pagehide', flush)
    api.registerView({ id: 'pad', view: padView(api, tabs, api.kit.windowPlace('seti.text-pad.window')) })
    registerRunbook(api, tabs)
    api.onDispose(() => {
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('pagehide', flush)
      void tabs.flush()
      tabs.dispose()
    })
  },
})
