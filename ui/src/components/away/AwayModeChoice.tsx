import { AWAY_MODES, type AwayMode } from '@seti/shared'
import { Hand, Waves, type LucideIcon } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'

const MODES: Record<AwayMode, { label: string; icon: LucideIcon; hint: string }> = {
  hold: {
    label: 'Hold',
    icon: Hand,
    hint: 'Seti allows nothing: held calls are denied with your message, questions answered, proposals shelved',
  },
  flow: {
    label: 'Flow',
    icon: Waves,
    hint: 'Seti allows once the calls it can prove are low-stakes (reads, edits in the agent folders, tests and builds in the sandbox) and holds the rest',
  },
}

/** Hold or Flow as one small segmented control, each with its consequence in a tooltip. */
export function AwayModeChoice({
  value,
  disabled = false,
  hintSide = 'bottom',
  onChange,
}: {
  value: AwayMode
  disabled?: boolean
  /** Where each mode's tooltip opens, clear of what follows the control. */
  hintSide?: 'top' | 'bottom'
  onChange: (mode: AwayMode) => void
}) {
  return (
    <div role="radiogroup" aria-label="Away mode" className="inline-flex w-fit rounded-md border p-0.5">
      {AWAY_MODES.map((mode) => {
        const { label, icon: Icon, hint } = MODES[mode]
        const on = mode === value
        return (
          <Hint key={mode} text={hint} side={hintSide}>
            <Button
              role="radio"
              aria-checked={on}
              size="xs"
              variant={on ? 'secondary' : 'ghost'}
              disabled={disabled}
              className="pointer-coarse:min-h-11"
              onClick={() => {
                if (!on) {
                  onChange(mode)
                }
              }}
            >
              <Icon />
              {label}
            </Button>
          </Hint>
        )
      })}
    </div>
  )
}
