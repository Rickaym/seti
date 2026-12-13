import { StatusGlyph } from '@/components/StatusGlyph'
import { useAutoJoinStatus, useEaCall } from '@/components/ea/call-context'
import { useEaLive, useEaNavState, type EaNavState } from '@/components/ea/ea-nav-state'
import { spokenState } from '@/components/ea/live-words'
import { setupNeed, useEaHealth } from '@/components/ea/useEaHealth'
import type { SidebarItem } from '@/lib/sections'
import { cn } from '@/lib/utils'
import { EaChip } from './EaChip'
import { SectionRow } from './SectionRow'
import { chipLook } from './ea-chip'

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
function RailEa({ item, current, state, live }: Omit<EaRowProps, 'rail'> & { state: EaNavState; live: boolean }) {
  const call = useEaCall()
  const need = setupNeed(useEaHealth().state)
  const glyph = live ? 'running' : state.glyph
  const mark =
    glyph === null ? null : (
      <span data-slot="ea-state" className="absolute -top-2 -right-3 flex">
        <StatusGlyph state={glyph} size={live ? 'row' : 'count'} label={null} />
      </span>
    )
  const { name } = chipLook(call, need, live)
  return <SectionRow item={item} current={current} rail name={name} railMark={mark} detail={state.detail} />
}

/** The EA's one chip in the sidebar, or its icon in the rail, with the live state's announcement. */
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
      className={cn(rail ? 'flex justify-center pt-2' : 'px-2 pt-2 pb-0.5')}
    >
      {rail ? (
        <RailEa item={item} current={current} state={state} live={live} />
      ) : (
        <EaChip item={item} current={current} state={state} live={live} />
      )}
      <Announcer live={live} />
    </div>
  )
}
