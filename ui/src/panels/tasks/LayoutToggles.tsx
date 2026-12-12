import { useSyncExternalStore } from 'react'
import { ToggleButton } from '@/components/ToggleButton'
import { DropdownMenuCheckboxItem } from '@/components/ui/dropdown-menu'
import { useNarrow } from '@/hooks/useMedia'
import { navigate } from '@/lib/route'
import { setLayoutActive, useLayouts, type AgentsLayout } from '@/panels/tasks/agents-layouts'

function LayoutToggle({ layout, onShown }: { layout: AgentsLayout; onShown?: () => void }) {
  const on = useSyncExternalStore(layout.active.subscribe, layout.active.get)
  const Icon = layout.icon
  return (
    <ToggleButton
      pressed={on}
      onPressedChange={(next) => {
        setLayoutActive(layout, next)
        if (next) {
          onShown?.()
        }
      }}
      icon={<Icon />}
      label={layout.title}
      iconOnly
      hint={layout.hint(on)}
    />
  )
}

function LayoutMenuItem({ layout }: { layout: AgentsLayout }) {
  const on = useSyncExternalStore(layout.active.subscribe, layout.active.get)
  const Icon = layout.icon
  return (
    <DropdownMenuCheckboxItem
      checked={on}
      onCheckedChange={(next) => {
        setLayoutActive(layout, next)
      }}
    >
      <Icon />
      {layout.title}
    </DropdownMenuCheckboxItem>
  )
}

/** The layouts a phone can show, as items of the agent list's menu. */
export function LayoutMenuItems() {
  return useLayouts(true).map((layout) => <LayoutMenuItem key={layout.key} layout={layout} />)
}

const showAgents = () => {
  navigate('agents')
}

/** The layouts on Home's header, after a hairline; turning one on opens the Agents page. */
export function HomeLayoutToggles() {
  const narrow = useNarrow()
  const layouts = useLayouts(narrow)
  if (layouts.length === 0) {
    return null
  }
  return (
    <div role="group" aria-label="Agent layouts" className="flex items-center gap-1">
      <span aria-hidden className="mx-1 h-4 w-px bg-border" />
      {layouts.map((layout) => (
        <LayoutToggle key={layout.key} layout={layout} onShown={showAgents} />
      ))}
    </div>
  )
}
