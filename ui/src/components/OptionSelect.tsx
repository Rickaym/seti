import type { ReactNode, Ref } from 'react'
import { TOUCH_OPTION } from '@/components/ModelSelect'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'

/** One choice of an OptionSelect; its value may be empty, as a native option's may. */
interface Choice {
  value: string
  label: string
  disabled?: boolean
}

export interface OptionSelectProps {
  value: string
  choices: readonly Choice[]
  onChange: (value: string) => void
  /** The accessible name, unless a label element names the trigger through `id`. */
  label?: string
  id?: string
  icon?: ReactNode
  /** Shown while the value is empty and no choice is empty. */
  placeholder?: string
  disabled?: boolean
  invalid?: boolean
  size?: 'sm' | 'default'
  className?: string
  ref?: Ref<HTMLButtonElement>
}

const EMPTY = '\u0000empty'

const encode = (value: string) => (value === '' ? EMPTY : value)
const decode = (value: string) => (value === EMPTY ? '' : value)

/** A themed list of choices, in place of the browser's own select, at touch size on a phone. */
export function OptionSelect({
  value,
  choices,
  onChange,
  label,
  id,
  icon,
  placeholder,
  disabled = false,
  invalid = false,
  size = 'default',
  className,
  ref,
}: OptionSelectProps) {
  return (
    <Select
      value={value === '' && placeholder !== undefined && !choices.some((c) => c.value === '') ? '' : encode(value)}
      disabled={disabled}
      onValueChange={(next) => {
        onChange(decode(next))
      }}
    >
      <SelectTrigger
        ref={ref}
        id={id}
        aria-label={label}
        aria-invalid={invalid || undefined}
        size={size}
        className={cn('max-w-full min-w-0 pointer-coarse:h-11', className)}
      >
        {icon}
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent
        position="popper"
        align="start"
        className="max-h-[min(24rem,var(--radix-select-content-available-height))]"
      >
        {choices.map((choice) => (
          <SelectItem
            key={choice.value}
            value={encode(choice.value)}
            disabled={choice.disabled}
            className={TOUCH_OPTION}
          >
            {choice.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
