import type { TerminalRef } from '@seti/shared'
import { Plus, RotateCcw, Search, Terminal as TerminalIcon, X } from 'lucide-react'
import { useEffect, useState, type ReactElement, type ReactNode } from 'react'
import { DetailBar, DetailBarActions } from '@/components/DetailBar'
import { Hint } from '@/components/Hint'
import { BackButton } from '@/components/SplitPane'
import { useCalmLayout } from '@/components/theme/layout'
import { Button } from '@/components/ui/button'
import { useNarrow } from '@/hooks/useMedia'
import { PANEL } from '@/lib/panels'
import { navigate, TERMINAL_ROUTE } from '@/lib/route'
import { ModTerminalActions } from '@/mods/ModTerminalActions'
import { setLayoutActive, useLayouts, type AgentsLayout } from '@/panels/tasks/agents-layouts'
import { CalmTerminalBar } from './CalmTerminalBar'
import { TerminalName } from './TerminalName'
import { TerminalSwitcher } from './TerminalSwitcher'
import { TerminalView } from './TerminalView'
import { shellStarts, stopShell } from './shells'
import { HOME_PLACE } from './terminal-list'
import {
  closeTerminal,
  openNewTerminal,
  openTerminalAlone,
  recentTerminal,
  refreshTerminalSources,
  renameTerminal,
  useTerminals,
} from './terminal-sources'
import { terminalStore } from './terminal-store'
import type { ShellWhere } from './useTerminalSocket'

/** Moves the terminal into a layout, turning the layout on to show it. */
function AdoptButton({ layout, terminal }: { layout: AgentsLayout; terminal: TerminalRef }) {
  const name = layout.title.toLowerCase()
  const Icon = layout.icon
  return (
    <Hint text={`Move to the ${name}; the shell keeps running`}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Open in ${name}`}
        onClick={() => {
          setLayoutActive(layout, true)
          layout.adoptTerminal?.(terminal)
        }}
      >
        <Icon />
      </Button>
    </Hint>
  )
}

/** After a close: the Terminals page in Calm, else the terminal shown last or the Agents page. */
function showNext(calm: boolean): void {
  const next = recentTerminal()
  if (calm) {
    navigate('agents', TERMINAL_ROUTE)
  } else if (next === null) {
    navigate('agents')
  } else {
    openTerminalAlone(next)
  }
}

function ClosedTerminal() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-sm text-muted-foreground">This terminal is closed.</p>
      <Button
        variant="outline"
        size="sm"
        className="calm:rounded-lg"
        onClick={() => {
          openNewTerminal(HOME_PLACE)
        }}
      >
        <Plus />
        New terminal
      </Button>
    </div>
  )
}

interface ActionProps {
  label: string
  hint: string
  /** Its name in the Calm bar on a wide screen, where actions show their words. */
  word: string | null
  icon: ReactNode
  onClick: () => void
}

function Action({ label, hint, word, icon, onClick }: ActionProps) {
  return (
    <Hint text={hint}>
      <Button
        variant="ghost"
        size={word === null ? 'icon-sm' : 'sm'}
        aria-label={label}
        className="calm:rounded-lg calm:text-muted-foreground calm:pointer-coarse:size-11 calm:hover:text-foreground"
        onClick={onClick}
      >
        {icon}
        {word}
      </Button>
    </Hint>
  )
}

interface ActionsProps {
  terminal: TerminalRef
  layouts: readonly AgentsLayout[]
  /** Calm on a wide screen, where Find, Restart and Close show their words. */
  words: boolean
  onFind: () => void
  onRestart: () => void
  onClose: () => void
}

function TerminalActions({ terminal, layouts, words, onFind, onRestart, onClose }: ActionsProps) {
  return (
    <>
      {layouts.map((layout) => (
        <AdoptButton key={layout.key} layout={layout} terminal={terminal} />
      ))}
      <ModTerminalActions terminal={terminal.id} />
      <Action
        label="Find in terminal output"
        hint="Find in the output (Ctrl+Shift+F)"
        word={words ? 'Find' : null}
        icon={<Search />}
        onClick={onFind}
      />
      <Action
        label="Restart terminal"
        hint="Restart with a new shell"
        word={words ? 'Restart' : null}
        icon={<RotateCcw />}
        onClick={onRestart}
      />
      <Action
        label="Close terminal"
        hint="Close and end the shell"
        word={words ? 'Close' : null}
        icon={<X />}
        onClick={onClose}
      />
    </>
  )
}

/** One terminal as the whole detail view, the way an agent opens alone; phones get soft keys. */
function TerminalAlone({ id }: { id: string }) {
  const narrow = useNarrow()
  const [calm] = useCalmLayout()
  const layouts = useLayouts(narrow).filter((layout) => layout.adoptTerminal !== undefined)
  const known = useTerminals()
  const terminal = known.find((entry) => entry.terminal.id === id)?.terminal
  const [editing, setEditing] = useState(false)
  const [run, setRun] = useState(0)
  const [finds, setFinds] = useState(0)
  const [where, setWhere] = useState<ShellWhere | null>(null)
  useEffect(() => {
    terminalStore.touch(id)
  }, [id])
  useEffect(() => {
    void refreshTerminalSources()
  }, [])
  if (terminal === undefined) {
    return <ClosedTerminal />
  }
  const restart = async () => {
    await stopShell(terminal.id)
    shellStarts.allow(terminal.id)
    setRun((n) => n + 1)
  }
  const name = editing ? (
    <TerminalName
      name={terminal.name}
      label="Terminal name"
      onCommit={(next) => {
        renameTerminal(terminal.id, next)
      }}
      onDone={() => {
        setEditing(false)
      }}
      className="w-44"
    />
  ) : (
    <TerminalSwitcher
      current={terminal}
      known={known}
      onRename={() => {
        setEditing(true)
      }}
    />
  )
  const actions = (
    <TerminalActions
      terminal={terminal}
      layouts={layouts}
      words={calm && !narrow}
      onFind={() => {
        setFinds((n) => n + 1)
      }}
      onRestart={() => void restart()}
      onClose={() => {
        closeTerminal(terminal.id)
        showNext(calm)
      }}
    />
  )
  return (
    <section aria-label="Terminal" {...PANEL} className="flex h-full min-h-0 flex-col bg-background">
      {calm ? (
        <div className="typing:not-focus-within:hidden">
          <CalmTerminalBar terminal={terminal} narrow={narrow} where={where} name={name} actions={actions} />
        </div>
      ) : (
        <DetailBar className="typing:not-focus-within:hidden">
          <BackButton section="agents" label="agents" />
          <TerminalIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          {name}
          {where !== null && (
            <Hint slow text={where.cwd}>
              <span className="min-w-0 truncate text-2xs text-muted-foreground max-md:hidden">
                {where.sandboxed ? 'in the sandbox' : 'on this machine'} <span className="font-mono">{where.cwd}</span>
              </span>
            </Hint>
          )}
          <DetailBarActions>{actions}</DetailBarActions>
        </DetailBar>
      )}
      <div className="relative min-h-0 flex-1">
        <TerminalView
          key={run}
          tab={{ id: terminal.id, taskId: terminal.task }}
          active
          softKeys={narrow}
          primary
          onReady={setWhere}
          findRequest={finds}
        />
      </div>
    </section>
  )
}

/** Terminal `id` alone, or the detail the address otherwise names when it names no terminal. */
export function TerminalOr({ id, detail }: { id: string | null; detail: () => ReactElement }): ReactElement {
  return id === null ? detail() : <TerminalAlone key={id} id={id} />
}
