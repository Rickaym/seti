import { RETRYING_LABEL } from '@/hooks/useClientSend'
import { useUserName } from '@/hooks/useUserName'
import { CalmStartPage } from '@/panels/tasks/start/CalmStartPage'
import { useStartAgent } from '@/panels/tasks/start/useStartAgent'

const HINT = 'Enter starts it, Ctrl+Enter adds a line. It works in its own folder and clones what it needs.'
const TOUCH_HINT = 'It works in its own folder and clones what it needs.'
const UNSANDBOXED = 'Starts outside the sandbox, with your access to every file, host and credential.'

/** What the composer says while idle: a start on Codex or unsandboxed says so first. */
function idleHint(sandboxed: boolean, touch: boolean, runtimeHint: string | null): string {
  if (runtimeHint !== null) {
    return runtimeHint
  }
  if (!sandboxed) {
    return UNSANDBOXED
  }
  return touch ? TOUCH_HINT : HINT
}

/** Older installs stored "there" when git had no name, so it greets nobody in particular. */
function greeting(name: string | null): string {
  const named = name?.trim() ?? ''
  return named === '' || named.toLowerCase() === 'there' ? 'Your move' : `Your move, ${named}`
}

/** The start of every agent: one message, and Seti sets the rest up. */
export function StartPage({ routeId = null }: { routeId?: string | null }) {
  const name = useUserName()
  const start = useStartAgent()
  return (
    <CalmStartPage
      start={start}
      greeting={`${greeting(name)}.`}
      idle={idleHint(start.sandboxed, start.touch, start.runtimeHint)}
      retryingLabel={RETRYING_LABEL}
      routeId={routeId}
    />
  )
}
