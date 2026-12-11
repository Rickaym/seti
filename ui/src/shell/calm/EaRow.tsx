import { StatusGlyph } from '@/components/StatusGlyph'
import { EaRowControls, EaRowState } from '@/components/ea/EaNavState'
import { useEaNavState } from '@/components/ea/ea-nav-state'
import type { SidebarItem } from '@/lib/sections'
import { cn } from '@/lib/utils'
import { SectionRow } from './SectionRow'

interface EaRowProps {
  item: SidebarItem
  current: boolean
  rail: boolean
}

/**
 * The EA's row: a press opens its page, its end says what the EA is doing, and beside it sit the
 * call controls (call between calls; mute and hang up during one). The rail marks the icon.
 */
export function EaRow({ item, current, rail }: EaRowProps) {
  const state = useEaNavState()
  const mark =
    state.glyph === null ? null : (
      <span data-slot="ea-state" className="absolute -top-1 -right-1.5 flex rounded-full bg-sidebar p-px">
        <StatusGlyph state={state.glyph} size="count" label={null} />
      </span>
    )
  if (rail) {
    return <SectionRow item={item} current={current} rail railMark={mark} detail={state.detail} />
  }
  const controls = <EaRowControls state={state} />
  return (
    <div className="group/ea relative" data-slot="ea-row">
      <SectionRow
        item={item}
        current={current}
        rail={false}
        end={<EaRowState state={state} compact={false} />}
        detail={state.detail}
        className={cn(state.live ? 'pr-17' : state.callable && 'pr-10')}
      />
      <span className="absolute inset-y-0 right-1 flex items-center">{controls}</span>
    </div>
  )
}
