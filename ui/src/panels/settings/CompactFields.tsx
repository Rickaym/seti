import { COMPACT_DEFAULT_WINDOW_K, COMPACT_INSTRUCTIONS_MAX } from '@seti/shared'
import { useId } from 'react'
import { Hint } from '@/components/Hint'
import { SettingSwitch } from '@/components/SettingSwitch'
import { FindableTextarea } from '@/components/find/FindableTextarea'
import { Input } from '@/components/ui/input'
import type { CompactForm } from './compact-form'

const EXPLAIN = {
  window: `Context window: the size to compact against, 100k to 1000k tokens, ${String(COMPACT_DEFAULT_WINDOW_K)}k by default; a model with a smaller window compacts against its own. Compaction starts about 33k short of it. Blank leaves it to Claude Code, which compacts near the model's full window.`,
  pct: 'Compact at: earlier, at this share of the window; needs a context window.',
  off: 'Off, the conversation compacts only when you send /compact.',
}

function NumberField({
  label,
  unit,
  hint,
  value,
  placeholder,
  invalid,
  disabled,
  onChange,
}: {
  label: string
  unit: string
  hint: string
  value: string
  placeholder: string
  invalid: boolean
  disabled: boolean
  onChange: (value: string) => void
}) {
  return (
    <label className="flex items-center gap-1.5">
      <span className="text-muted-foreground">{label}</span>
      <Hint text={hint}>
        <Input
          aria-label={label}
          type="number"
          inputMode="numeric"
          placeholder={placeholder}
          value={value}
          aria-invalid={invalid}
          disabled={disabled}
          onChange={(event) => {
            onChange(event.target.value)
          }}
          className="h-7 w-18"
        />
      </Hint>
      <span className="text-muted-foreground">{unit}</span>
    </label>
  )
}

/** Auto compact on or off, its context window and point, and what every summary should keep. */
export function CompactFields({
  form,
  invalid,
  onChange,
  disabled = false,
}: {
  form: CompactForm
  invalid: boolean
  onChange: (next: CompactForm) => void
  disabled?: boolean
}) {
  const explained = useId()
  const off = disabled || !form.auto
  return (
    <div className="w-full space-y-2 break-normal">
      <div role="group" aria-describedby={explained} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <SettingSwitch
          showLabel
          checked={form.auto}
          disabled={disabled}
          onCheckedChange={(auto) => {
            onChange({ ...form, auto })
          }}
          label="Auto compact"
          hint={form.auto ? 'Compact only when /compact is sent' : 'Compact as the context fills'}
        />
        <NumberField
          label="Context window"
          unit="k tokens"
          hint="The context size to compact against; blank for Claude Code's own"
          value={form.window}
          placeholder="auto"
          invalid={invalid}
          disabled={off}
          onChange={(window) => {
            onChange({ ...form, window })
          }}
        />
        <NumberField
          label="Compact at"
          unit="%"
          hint="Compact earlier, at this share of the window"
          value={form.pct}
          placeholder="-"
          invalid={invalid}
          disabled={off || form.window.trim() === ''}
          onChange={(pct) => {
            onChange({ ...form, pct })
          }}
        />
      </div>
      <p id={explained} className="text-meta text-muted-foreground">
        {form.auto ? `${EXPLAIN.window} ${EXPLAIN.pct}` : EXPLAIN.off}
      </p>
      <FindableTextarea
        aria-label="Compact instructions"
        placeholder="What each summary keeps, such as the files changed and open decisions"
        maxLength={COMPACT_INSTRUCTIONS_MAX}
        value={form.instructions}
        disabled={disabled}
        onChange={(event) => {
          onChange({ ...form, instructions: event.target.value })
        }}
        className="min-h-14"
      />
    </div>
  )
}
