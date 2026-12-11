import { useSyncExternalStore } from 'react'
import { ToggleButton } from '@/components/ToggleButton'
import { useCalmLayout } from '@/components/theme/layout'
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

/** The Agents list's switch between one agent and each layout this screen can show. */
export function LayoutToggles({ narrow }: { narrow: boolean }) {
  return useLayouts(narrow).map((layout) => <LayoutToggle key={layout.key} layout={layout} />)
}

const showAgents = () => {
  navigate('agents')
}

/** The layouts on Home's header in Calm, after a hairline; turning one on opens the Agents page. */
export function HomeLayoutToggles() {
  const [calm] = useCalmLayout()
  const narrow = useNarrow()
  const layouts = useLayouts(narrow)
  if (!calm || layouts.length === 0) {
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
