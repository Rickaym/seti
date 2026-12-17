import { Hint } from '@/components/Hint'
import { AutoJoinPrompt } from '@/components/ea/AutoJoinPrompt'
import { EaRowControls } from '@/components/ea/EaNavState'
import { CallLight, UnreadBadge } from '@/components/ea/LiveParts'
import { MeterBars } from '@/components/ea/MeterBars'
import { useAutoJoinStatus, useEaCall } from '@/components/ea/call-context'
import { callActive } from '@/components/ea/call-state'
import { listeningLocally, LOCAL_HINT, meterTrack } from '@/components/ea/call-status'
import type { EaNavState } from '@/components/ea/ea-nav-state'
import { setupNeed, useEaHealth } from '@/components/ea/useEaHealth'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { plainLine } from '@/components/markdown-text/parsed'
import { chordAria, chordLabel, sectionChord, type Chord } from '@/components/shortcuts/chords'
import type { SidebarItem } from '@/lib/sections'
import { cn } from '@/lib/utils'
import { chipLook, type ChipLook, type ChipTone } from './ea-chip'
import { openEa } from './open-ea'

const SURFACE: Record<ChipTone, string> = {
  live: 'bg-surface-raised shadow-raised',
  quiet: 'bg-surface-sunken inset-shadow-sunken',
  fault: 'bg-surface-sunken inset-shadow-sunken',
}

const WORD: Record<ChipTone, string> = {
  live: 'text-foreground/85',
  quiet: 'text-muted-foreground',
  fault: 'text-destructive',
}

/** The line under the state: a call's words, a wait for a click or a failed call's reason. */
function Line({ look, prompt }: { look: ChipLook; prompt: boolean }) {
  if (prompt) {
    return (
      <div className="flex h-6 min-w-0 px-1 pb-1">
        <AutoJoinPrompt className="w-full rounded-md px-1.5 text-meta" />
      </div>
    )
  }
  if (look.line === '') {
    return null
  }
  const text = (
    <p
      data-testid={look.caption ? 'ea-bar-caption' : 'ea-row-line'}
      className="h-6 min-w-0 truncate px-2.5 pb-1 text-meta leading-5 text-muted-foreground"
    >
      <MarkdownLine text={look.line} />
    </p>
  )
  return look.caption || look.tone === 'fault' ? (
    <Hint text={plainLine(look.line)} slow>
      {text}
    </Hint>
  ) : (
    text
  )
}

const openHint = (chord: Chord | null) => (chord === null ? 'Open the EA' : `Open the EA (${chordLabel(chord)})`)

interface ChipProps {
  item: SidebarItem
  current: boolean
  state: EaNavState
  live: boolean
}

/**
 * The EA's one chip: the light, EA and its state, which open the EA (see `openEa`); then the
 * unread count and the call buttons; under them one line while a call is live or failed, and
 * none at rest or while the EA is off, whose fix is in the tooltip.
 */
export function EaChip({ item, current, state, live }: ChipProps) {
  const call = useEaCall()
  const health = useEaHealth().state
  const need = setupNeed(health)
  const prompt = useAutoJoinStatus() === 'needs-gesture' || call.audioBlocked
  const look = chipLook(call, need, live)
  const active = callActive(call.phase)
  const chord = item.digit === null ? null : sectionChord(item.digit)
  const { signals } = call
  return (
    <div
      data-slot="ea-chip"
      data-tone={look.tone}
      data-testid={active ? 'ea-bar' : undefined}
      className={cn(
        'rounded-lg motion-safe:transition-[background-color,box-shadow] motion-safe:duration-300 motion-safe:ease-out',
        SURFACE[look.tone],
      )}
    >
      <div className="flex items-center gap-0.5 p-1">
        <Hint text={look.fix ?? openHint(chord)}>
          <button
            type="button"
            aria-label={look.name}
            aria-current={current ? 'page' : undefined}
            aria-keyshortcuts={chord === null ? undefined : chordAria(chord)}
            onClick={() => {
              openEa(health)
            }}
            className="focus-ring flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-left transition-colors hover:bg-accent aria-[current=page]:bg-accent pointer-coarse:h-11"
          >
            <CallLight call={call} light={look.light} className="size-2" />
            <span
              className={cn(
                'text-meta font-semibold tracking-[0.08em]',
                look.tone === 'live' ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              EA
            </span>
            <Hint text={listeningLocally(call) ? LOCAL_HINT : undefined}>
              <span
                data-testid={active ? 'ea-bar-status' : 'ea-row-word'}
                className={cn('min-w-0 truncate text-ui', WORD[look.tone])}
              >
                {look.word}
              </span>
            </Hint>
            {active && (
              <MeterBars
                track={meterTrack(call)}
                active={call.phase === 'connected' && (signals.botSpeaking || signals.userSpeaking)}
                tone={signals.botSpeaking ? 'bot' : 'user'}
                count={7}
                className="ml-auto h-3 shrink-0 gap-[2px]"
              />
            )}
          </button>
        </Hint>
        <UnreadBadge className="h-7" />
        <EaRowControls state={state} />
      </div>
      <Line look={look} prompt={prompt} />
    </div>
  )
}
