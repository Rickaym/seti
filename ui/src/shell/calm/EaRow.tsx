import { useId, useRef } from 'react'
import { StatusGlyph } from '@/components/StatusGlyph'
import { AutoJoinPrompt } from '@/components/ea/AutoJoinPrompt'
import { EaDetails } from '@/components/ea/EaDetails'
import { EaRowControls, EaRowState } from '@/components/ea/EaNavState'
import { useAutoJoinStatus, useEaCall } from '@/components/ea/call-context'
import { callActive } from '@/components/ea/call-state'
import { useEaLive, useEaNavState, type EaNavState } from '@/components/ea/ea-nav-state'
import { spokenState } from '@/components/ea/live-words'
import { useDisclosure } from '@/components/ea/useDisclosure'
import { setupNeed, useEaHealth } from '@/components/ea/useEaHealth'
import { useCoarsePointer } from '@/hooks/useMedia'
import type { SidebarItem } from '@/lib/sections'
import { cn } from '@/lib/utils'
import { EaLiveChip } from './EaLiveChip'
import { SectionRow } from './SectionRow'
import { SmoothHeight } from './SmoothHeight'

interface EaRowProps {
  item: SidebarItem
  current: boolean
  rail: boolean
}

/** The live state's one polite announcement, said once each time it changes. */
function Announcer({ live }: { live: boolean }) {
  const call = useEaCall()
  return (
    <span role="status" className="sr-only">
      {spokenState(call, live)}
    </span>
  )
}

/** The rail's EA icon: its shape breathes while the EA is live, and its name says the state. */
function RailEa({ item, current, state, live }: EaRowProps & { state: EaNavState; live: boolean }) {
  const glyph = live ? 'running' : state.glyph
  const mark =
    glyph === null ? null : (
      <span data-slot="ea-state" className="absolute -top-2 -right-3 flex">
        <StatusGlyph state={glyph} size={live ? 'row' : 'count'} label={null} />
      </span>
    )
  const name = live && state.word !== null ? `${item.label}: ${state.word}` : item.label
  return <SectionRow item={item} current={current} rail name={name} railMark={mark} detail={state.detail} />
}

/** The EA's row at rest: a press opens its page; its end says what the EA is doing. */
function RestRow({ item, current, state, quiet }: Omit<EaRowProps, 'rail'> & { state: EaNavState; quiet: boolean }) {
  return (
    <div className="relative">
      <SectionRow
        item={item}
        current={current}
        rail={false}
        end={quiet ? null : <EaRowState state={state} compact={false} />}
        detail={state.detail}
        className={cn(state.callable && 'pr-10')}
      />
      <span className="absolute inset-y-0 right-1 flex items-center">
        <EaRowControls state={state} />
      </span>
    </div>
  )
}

/**
 * The sidebar's one EA row, above the icon grid. At rest it is a row like the others, with the
 * call button; while the EA is live it grows in place into the live chip, and back after.
 */
function FullEa({ item, current, state, live }: Omit<EaRowProps, 'rail'> & { state: EaNavState; live: boolean }) {
  const call = useEaCall()
  const need = setupNeed(useEaHealth().state)
  const root = useRef<HTMLDivElement>(null)
  const active = callActive(call.phase)
  const disclosure = useDisclosure(root, { hover: !useCoarsePointer() })
  const details = useId()
  return (
    <div ref={root} className="relative" {...disclosure.handlers}>
      <SmoothHeight>
        <div className="px-2 pt-2 pb-0.5">
          <div
            data-live={live ? '' : undefined}
            data-testid={active ? 'ea-bar' : undefined}
            className={cn(
              'rounded-lg border border-transparent',
              live && 'border-input bg-card motion-safe:animate-in motion-safe:fade-in-0',
            )}
          >
            {active ? (
              <EaLiveChip
                item={item}
                current={current}
                state={state}
                details={details}
                open={disclosure.open}
                onToggle={disclosure.toggle}
              />
            ) : (
              <RestRow item={item} current={current} state={state} quiet={live} />
            )}
            {live && <AutoJoinPrompt className="h-8 w-full rounded-b-lg px-2.5 text-meta" />}
          </div>
        </div>
      </SmoothHeight>
      {active && disclosure.open && (
        <EaDetails
          id={details}
          call={call}
          need={need}
          touch={false}
          sheet={false}
          panel={root}
          onClose={disclosure.close}
        />
      )}
    </div>
  )
}

/** The EA's one row in the sidebar, or its icon in the rail, with the live state's announcement. */
export function EaRow({ item, current, rail }: EaRowProps) {
  const state = useEaNavState()
  const live = useEaLive()
  return (
    <div
      role="group"
      aria-label="EA"
      data-slot="ea-row"
      data-testid="ea-item"
      data-join={useAutoJoinStatus()}
      className={cn(rail && 'flex justify-center pt-2')}
    >
      {rail ? (
        <RailEa item={item} current={current} rail state={state} live={live} />
      ) : (
        <FullEa item={item} current={current} state={state} live={live} />
      )}
      <Announcer live={live} />
    </div>
  )
}
