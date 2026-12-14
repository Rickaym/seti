import { lazy, Suspense, useLayoutEffect } from 'react'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import type { TerminalSessionProps } from './TerminalSession'
import { keptTerminals } from './kept-terminals'

const TerminalSession = lazy(async () =>
  import('@/panels/terminal/TerminalSession').then((m) => ({ default: m.TerminalSession })),
)

/** A terminal's shell, loading xterm on first use. */
export function TerminalBody(props: TerminalSessionProps) {
  return (
    <ErrorBoundary name="Terminal" resetKey={props.tab.id}>
      <Suspense fallback={<p className="p-4 text-sm text-muted-foreground">Loading terminal...</p>}>
        <TerminalSession {...props} />
      </Suspense>
    </ErrorBoundary>
  )
}

/** A terminal's shell in a layout or alone; it ends a kept view of the same terminal first. */
export function TerminalView(props: TerminalSessionProps) {
  const { id } = props.tab
  useLayoutEffect(() => {
    keptTerminals.drop(id)
  }, [id])
  return <TerminalBody {...props} />
}
