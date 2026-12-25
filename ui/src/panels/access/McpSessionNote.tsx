import type { AccessItem, McpSessionState } from '@seti/shared'
import { KeyRound, Puzzle } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Details } from '@/components/motion/Details'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { mcpFailureHint } from '@/lib/failure'
import { cn } from '@/lib/utils'
import { mcpBroken } from './access'

type Variant = 'success' | 'warning' | 'destructive' | 'muted'

const STYLE: Record<McpSessionState['status'], { label: string; variant: Variant }> = {
  connected: { label: 'connected', variant: 'success' },
  'needs-auth': { label: 'needs auth', variant: 'warning' },
  failed: { label: 'failed', variant: 'destructive' },
  pending: { label: 'pending', variant: 'muted' },
  disabled: { label: 'disabled', variant: 'muted' },
  not_loaded: { label: 'not loaded', variant: 'destructive' },
  not_in_sandbox: { label: 'not in the sandbox', variant: 'warning' },
}

const OFF = { label: 'plugin off', variant: 'muted' } as const

/** Why the server does not work: a plain hint for a failure, the raw error folded under it. */
function Reason({ state, broken }: { state: McpSessionState; broken: boolean }) {
  const hint = mcpFailureHint(state)
  const raw = state.reason
  if (hint === null) {
    return raw === null ? null : (
      <span className={cn('min-w-0 break-words', broken ? 'text-destructive' : 'text-muted-foreground')}>{raw}</span>
    )
  }
  if (raw === null || state.status === 'needs-auth') {
    return <span className="min-w-0 break-words text-destructive">{hint}</span>
  }
  return (
    <Details className="min-w-0">
      <summary className="cursor-pointer break-words text-destructive">{hint}</summary>
      <span className="mt-0.5 block font-mono break-all text-muted-foreground">{raw}</span>
    </Details>
  )
}

const outOfSandbox = (state: McpSessionState) => state.status === 'not_in_sandbox'

const badgeHint = (state: McpSessionState) =>
  outOfSandbox(state)
    ? "Seti leaves it out of this agent's sandbox, so no session has it"
    : `In the latest session, ${new Date(state.at).toLocaleString()}`

interface NoteProps {
  item: AccessItem
  onSignIn?: ((item: AccessItem) => void) | undefined
  /** Turns on the plugin that brings the server, as the plugin's own switch would. */
  onChange?: ((item: AccessItem, enabled: boolean) => void) | undefined
}

/** How the agent's latest session has an MCP server, why it does not work, and what to do. */
export function McpSessionNote({ item, onSignIn, onChange }: NoteProps) {
  const state = item.session
  if (state === null) {
    return null
  }
  const plugin = state.plugin_off
  const style = plugin === undefined ? STYLE[state.status] : OFF
  return (
    <div
      className={cn(
        'flex min-w-0 items-start gap-1.5 pt-0.5 text-meta',
        (plugin !== undefined || outOfSandbox(state)) && 'flex-wrap',
      )}
    >
      <Hint text={badgeHint(state)}>
        <Badge
          aria-label={outOfSandbox(state) ? 'Not in the sandbox' : `Latest session: ${style.label}`}
          variant={style.variant}
        >
          {style.label}
        </Badge>
      </Hint>
      <Reason state={state} broken={mcpBroken(item) && !outOfSandbox(state)} />
      {onChange !== undefined && plugin !== undefined && (
        <div className="basis-full">
          <Hint text={`Turn on the ${plugin.name} plugin for this agent`}>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                onChange({ ...item, kind: 'plugin', id: plugin.id, name: plugin.name }, true)
              }}
            >
              <Puzzle />
              Turn on
            </Button>
          </Hint>
        </div>
      )}
      {onSignIn !== undefined && state.sign_in === 'required' && (
        <Button
          type="button"
          size="xs"
          className="-my-0.5 shrink-0"
          onClick={() => {
            onSignIn(item)
          }}
        >
          <KeyRound />
          Sign in
        </Button>
      )}
      {onSignIn !== undefined && state.sign_in === 'again' && (
        <Hint text={`Sign in to ${item.name} again`}>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={`Sign in to ${item.name} again`}
            className="-my-0.5 shrink-0 text-muted-foreground"
            onClick={() => {
              onSignIn(item)
            }}
          >
            <KeyRound />
          </Button>
        </Hint>
      )}
    </div>
  )
}
