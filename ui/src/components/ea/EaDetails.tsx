import { Settings, TriangleAlert, X } from 'lucide-react'
import type { ReactNode, RefObject } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { CallControls } from './CallControls'
import { DeafLine } from './DeafLine'
import { MeterBars } from './MeterBars'
import { asleep, callActive, type CallState } from './call-state'
import { CALL_SHORTCUT, LIGHT, listeningLocally, LOCAL_HINT, meterTrack, statusOf } from './call-status'
import type { SetupNeed } from './useEaHealth'

interface EaDetailsProps {
  /** Kept in the page while closed, so the sheet slides away instead of vanishing. */
  open: boolean
  id: string
  call: CallState
  need: SetupNeed | null
  /** Touch screens get large call buttons and no shortcut hints. */
  touch: boolean
  panel: RefObject<HTMLDivElement | null>
  onClose: () => void
}

/** Touch screens skip the hint: a sheet focuses this button first, which would pop it open. */
function SettingsButton({ touch, onClose }: { touch: boolean; onClose: () => void }) {
  const button = (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label="EA settings"
      onClick={() => {
        navigate('settings', 'ea')
        onClose()
      }}
    >
      <Settings />
    </Button>
  )
  return touch ? button : <Hint text="Wake word, audio devices, model and relay">{button}</Hint>
}

interface HeaderProps {
  call: CallState
  setup: boolean
  touch: boolean
  onClose: () => void
}

function DetailsHeader({ call, setup, touch, onClose }: HeaderProps) {
  const status = statusOf(call)
  const active = callActive(call.phase)
  return (
    <header className="flex items-center gap-2 px-3 py-2">
      <span className={cn('size-2 shrink-0', LIGHT[status.light])} />
      <span className="font-medium tracking-normal normal-case" data-testid="ea-status">
        {status.label}
      </span>
      <span className="ml-auto text-muted-foreground">
        {!touch && (active || !setup) && (
          <>
            <kbd className="font-mono">{CALL_SHORTCUT.label}</kbd> {active ? 'hangs up' : 'calls'}
          </>
        )}
      </span>
      <SettingsButton touch={touch} onClose={onClose} />
      <Button variant="ghost" size="icon-xs" aria-label="Close" onClick={onClose}>
        <X />
      </Button>
    </header>
  )
}

/** Why the EA cannot take a call yet; the settings page says how to fix it. */
function SetupNotice({ need, onClose }: { need: SetupNeed; onClose: () => void }) {
  return (
    <p
      className="mx-3 mb-3 flex items-start gap-1.5 border border-warning/40 bg-warning/10 px-2.5 py-2 rounded-lg"
      role="status"
    >
      <TriangleAlert className="mt-px size-3.5 shrink-0 text-warning-text" aria-hidden="true" />
      <span className="min-w-0">
        {need.kind === 'down' ? 'The EA is not running.' : 'The EA needs a few keys.'}{' '}
        <Button
          variant="link"
          size="xs"
          className="h-auto px-0"
          onClick={() => {
            navigate('settings', 'ea')
            onClose()
          }}
        >
          Set it up
        </Button>
      </span>
    </p>
  )
}

function Levels({ call }: { call: CallState }) {
  const { signals } = call
  return (
    <div className="flex flex-col items-center gap-1 px-3 pb-3">
      <MeterBars
        track={meterTrack(call)}
        active={call.phase === 'connected' && (signals.botSpeaking || signals.userSpeaking)}
        tone={signals.botSpeaking ? 'bot' : 'user'}
        count={31}
        className="h-8"
      />
      {asleep(call) && call.wake !== null && (
        <span className="text-muted-foreground">Say &quot;{call.wake.phrase}&quot; to wake it</span>
      )}
      {listeningLocally(call) && (
        <span className="text-muted-foreground" data-testid="ea-local-hint">
          {LOCAL_HINT}
        </span>
      )}
    </div>
  )
}

/** The details as a bottom sheet. */
function DetailsSheet({
  open: shown,
  panel,
  onClose,
  children,
}: {
  open: boolean
  panel: RefObject<HTMLDivElement | null>
  onClose: () => void
  children: ReactNode
}) {
  return (
    <Sheet
      open={shown}
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <SheetContent ref={panel} side="bottom" showCloseButton={false} aria-describedby={undefined} className="gap-0">
        <SheetTitle className="sr-only">EA</SheetTitle>
        {children}
      </SheetContent>
    </Sheet>
  )
}

/** The call in a sheet: its state, the voice level and the call buttons; the rest is in settings. */
export function EaDetails({ open, id, call, need, touch, panel, onClose }: EaDetailsProps) {
  const setup = need !== null && call.phase !== 'connected'
  const body = (
    <>
      <DetailsHeader call={call} setup={setup} touch={touch} onClose={onClose} />
      <Levels call={call} />
      {call.phase === 'error' && call.error !== null && (
        <p className="mx-3 mb-3 border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-destructive rounded-lg">
          {call.error}
        </p>
      )}
      {setup && <SetupNotice need={need} onClose={onClose} />}
      <DeafLine call={call} touch={touch} className="mb-2" />
      <CallControls call={call} canStart={!setup} touch={touch} />
    </>
  )
  return (
    <DetailsSheet open={open} panel={panel} onClose={onClose}>
      <section id={id} aria-label="EA call" className="flex flex-col text-xs">
        {body}
      </section>
    </DetailsSheet>
  )
}
