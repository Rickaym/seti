import { defineMod, plainLine, type ModFenceProps, type ModSectionProps, type UiModApi } from '@seti/mod-api'
import { FlaskConical, Hand, Info, Plus } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import manifest from './seti-mod.json' with { type: 'json' }

/** The sample's section: its greeting from its own route, and a count kept in its storage. */
const homeView = (api: UiModApi) =>
  function SampleHome({ id }: ModSectionProps) {
    const [greeting, setGreeting] = useState('')
    const [count, setCount] = useState<number | null>(null)
    useEffect(() => {
      void api.request<{ text: string }>('GET', '/hello').then((answer) => {
        setGreeting(answer.text)
      })
    }, [])
    return (
      <div className="space-y-3 p-4 text-sm">
        <h1 className="text-lg font-semibold">Sample</h1>
        <p>{greeting}</p>
        {id !== null && <p>Opened at {id}</p>}
        <button
          type="button"
          className="rounded-md border border-border px-3 py-1"
          onClick={() => {
            void api.request<{ count: number }>('POST', '/count').then((answer) => {
              setCount(answer.count)
            })
          }}
        >
          Count
        </button>
        {count !== null && <p>Counted {count}</p>}
      </div>
    )
  }

/** How many times the sample's input hook saw Alt+Shift+K. */
const keys = { count: 0, listeners: new Set<() => void>() }

const subscribeKeys = (listener: () => void) => {
  keys.listeners.add(listener)
  return () => {
    keys.listeners.delete(listener)
  }
}

function onKeyDown(e: KeyboardEvent) {
  if (e.altKey && e.shiftKey && e.code === 'KeyK') {
    e.preventDefault()
    keys.count += 1
    for (const listener of keys.listeners) {
      listener()
    }
  }
}

function SampleStatus() {
  const count = useSyncExternalStore(subscribeKeys, () => keys.count)
  return <span className="flex items-center px-2">Sample on{count > 0 && `, ${String(count)} keys`}</span>
}

function SampleFence({ source }: ModFenceProps) {
  return <p className="rounded-lg border border-border p-2 text-sm">Sample fence: {source.trim().toUpperCase()}</p>
}

/** What the card setting asks of the sample's sidebar card, and its greeting as one plain line. */
function useCard(api: UiModApi): { mode: string; line: string } {
  const settings = api.useSettings()
  const mode = typeof settings?.card === 'string' ? settings.card : 'off'
  if (mode === 'throw') {
    throw new Error('The sample card failed on purpose')
  }
  const greeting = typeof settings?.greeting === 'string' ? settings.greeting : ''
  return { mode, line: `${plainLine(greeting, 40)} from the sample card` }
}

/** The sample's card above the EA: nothing while its setting is off, else a line and details. */
const cardView = (api: UiModApi) =>
  function SampleCard() {
    const { mode, line } = useCard(api)
    const { kit } = api
    if (mode === 'off') {
      return null
    }
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <kit.ChangingText text={line} track="sample.card" className="min-w-0 flex-1" hint />
          <kit.Popover.Root>
            <kit.Popover.Trigger asChild>
              <kit.Button variant="ghost" size="icon-xs" aria-label="Sample details">
                <Info />
              </kit.Button>
            </kit.Popover.Trigger>
            <kit.Popover.Content align="start" side="right">
              The sample card shows its greeting.
            </kit.Popover.Content>
          </kit.Popover.Root>
        </div>
        {mode === 'tall' && <p className="text-meta text-muted-foreground">A second line, so the card grows taller.</p>}
      </div>
    )
  }

/** The card's form in the collapsed rail: the sample's icon, with the line as its tooltip. */
const cardCompact = (api: UiModApi) =>
  function SampleCardCompact() {
    const { mode, line } = useCard(api)
    if (mode === 'off') {
      return null
    }
    return (
      <api.kit.Hint text={line}>
        <span role="img" aria-label="Sample card" className="flex size-8 items-center justify-center">
          <FlaskConical className="size-4" />
        </span>
      </api.kit.Hint>
    )
  }

/** Registers a section, status item, viewer, fence, command icons and a key; Seti draws settings. */
export const sampleUi = defineMod({
  manifest,
  ui: (api) => {
    api.registerSection({ id: 'home', icon: FlaskConical, view: homeView(api) })
    api.registerStatusBarItem({ id: 'count', view: SampleStatus })
    api.registerFileViewer({ id: 'notes', load: async () => import('./NotesView').then((m) => m.NotesView) })
    api.registerFenceRenderer({ language: 'sample', view: SampleFence })
    api.registerCommand({ id: 'count', icon: Plus })
    api.registerCommand({ id: 'wave', icon: Hand })
    api.registerInputHook({ id: 'keys', onKeyDown })
    api.registerSidebarCard({ id: 'card', view: cardView(api), compact: cardCompact(api) })
  },
})
