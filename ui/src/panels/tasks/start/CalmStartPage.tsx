import { Import } from 'lucide-react'
import { useMemo, useRef, useState, type Ref } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { refreshTaskLists } from '@/hooks/useTasks'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { ImportSessionsDialog } from '@/panels/tasks/import/ImportSessionsDialog'
import { LaunchColumn } from './LaunchColumn'
import { StartBox } from './StartBox'
import { StartHeader } from './StartHeader'
import { PLANNING, STARTING, type Launch } from './launch'
import { useLaunch, type LaunchParts } from './useLaunch'
import type { StartAgent } from './useStartAgent'

interface CalmStartProps {
  start: StartAgent
  greeting: string
  idle: string
  retryingLabel: string
  /** The agent the address names, which the page hands over to once it is the new one. */
  routeId: string | null
}

/** Import in the header: brings in Claude Code sessions from this machine as idle agents. */
function ImportButton({ tools }: { tools: Ref<HTMLSpanElement> }) {
  const [importing, setImporting] = useState(false)
  return (
    <span ref={tools} className="flex items-center">
      <Hint text="Bring in Claude Code sessions from this machine as idle agents (Alt+I)">
        <Button
          variant="ghost"
          size="sm"
          className="rounded-lg text-muted-foreground pointer-coarse:h-11"
          onClick={() => {
            setImporting(true)
          }}
        >
          <Import />
          Import
        </Button>
      </Hint>
      {importing && (
        <ImportSessionsDialog
          onClose={() => {
            setImporting(false)
          }}
          onDone={(taskId) => {
            setImporting(false)
            refreshTaskLists()
            navigate('agents', taskId)
          }}
        />
      )}
    </span>
  )
}

/** What the quiet line under the first message says Seti is doing. */
function progressOf(launch: Launch, retrying: string | null): string {
  if (retrying !== null) {
    return retrying
  }
  return launch.phase === 'created' ? STARTING : PLANNING
}

/**
 * The start page in the Calm layout: the chat's own message box under a greeting, facts as
 * chips. Sending turns it into the new agent's chat in place, and the agent's view takes over.
 */
export function CalmStartPage({ start, greeting, idle, retryingLabel, routeId }: CalmStartProps) {
  const root = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const bubble = useRef<HTMLDivElement>(null)
  const line = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLDivElement>(null)
  const chips = useRef<HTMLDivElement>(null)
  const tools = useRef<HTMLSpanElement>(null)
  const parts = useMemo<LaunchParts>(
    () => ({ root, box, bubble, line, leaving: () => [heading.current, chips.current, tools.current] }),
    [],
  )
  const { launch, queued, flow, sendNext } = useLaunch(start, parts, routeId)
  const launched = launch.phase !== 'idle'
  const created = launch.phase === 'created' ? launch : null
  return (
    <div
      ref={root}
      data-start-page=""
      {...agentColorAttr(created?.color ?? null)}
      className={cn(
        '@container/agent relative flex h-full min-h-0 flex-col bg-background',
        launched ? 'overflow-hidden' : 'overflow-y-auto',
      )}
    >
      <StartHeader
        launched={launched}
        title={created?.title ?? null}
        color={created?.color ?? null}
        tools={<ImportButton tools={tools} />}
      />
      {launched ? (
        <LaunchColumn
          messages={[launch.text, ...queued]}
          status={progressOf(launch, start.retrying ? retryingLabel : null)}
          bubble={bubble}
          line={line}
        />
      ) : (
        <div ref={heading} className="shrink-0 px-8 pt-[12vh] max-md:px-2.5 max-md:pt-4">
          <h2 className="mx-auto max-w-180 pb-3.5 font-heading text-[2rem]/tight max-md:pb-1.5 max-md:text-[1.625rem]/tight">
            {greeting}
          </h2>
        </div>
      )}
      <StartBox
        start={start}
        launched={launched}
        onSend={launched ? sendNext : () => void start.start(flow)}
        idle={idle}
        box={box}
        chips={chips}
      />
      {!launched && <div aria-hidden className="flex-1" />}
    </div>
  )
}
