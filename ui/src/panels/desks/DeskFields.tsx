import type { DeskField } from '@seti/shared'
import { useId } from 'react'
import { FindableTextarea } from '@/components/find/FindableTextarea'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { pickedOf, TEXT_MAX, type DeskValues } from './desk-values'

interface FieldProps {
  field: DeskField
  value: string | string[] | undefined
  onChange: (value: string | string[]) => void
}

/** A choice as buttons that press on and off: one at a time, or several where it takes them. */
function ChoiceInput({ field, value, onChange }: FieldProps) {
  const picked = pickedOf(value)
  return (
    <div role="group" aria-label={field.label} className="flex flex-wrap gap-1.5">
      {(field.options ?? []).map((option) => {
        const on = picked.includes(option)
        return (
          <Button
            key={option}
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={on}
            className={cn(
              'h-8 rounded-full pointer-coarse:min-h-11',
              on && 'border-(--agent-hairline) bg-(--agent-faint) text-foreground',
            )}
            onClick={() => {
              if (field.multiple === true) {
                onChange(on ? picked.filter((entry) => entry !== option) : [...picked, option])
              } else {
                onChange(on ? '' : option)
              }
            }}
          >
            {option}
          </Button>
        )
      })}
    </div>
  )
}

function FieldInput({ field, value, onChange }: FieldProps) {
  const text = typeof value === 'string' ? value : ''
  switch (field.kind) {
    case 'choice':
      return <ChoiceInput field={field} value={value} onChange={onChange} />
    case 'long_text':
      return (
        <FindableTextarea
          aria-label={field.label}
          rows={2}
          className="min-h-14 resize-none rounded-[12px] bg-background text-prose md:text-prose"
          value={text}
          maxLength={field.max_length ?? TEXT_MAX.long_text}
          onChange={(e) => {
            onChange(e.target.value)
          }}
        />
      )
    case 'short_text':
      return (
        <Input
          aria-label={field.label}
          value={text}
          maxLength={field.max_length ?? TEXT_MAX.short_text}
          onChange={(e) => {
            onChange(e.target.value)
          }}
        />
      )
    case 'number':
      return (
        <Input
          aria-label={field.label}
          type="number"
          inputMode="decimal"
          className="w-40"
          value={text}
          onChange={(e) => {
            onChange(e.target.value)
          }}
        />
      )
    case 'date':
      return (
        <Input
          aria-label={field.label}
          type="date"
          className="w-48"
          value={text}
          onChange={(e) => {
            onChange(e.target.value)
          }}
        />
      )
  }
}

/** The fields an action or a card asks for, each with its label and, for text, how much is left. */
export function DeskFields({
  fields,
  values,
  onChange,
}: {
  fields: readonly DeskField[]
  values: DeskValues
  onChange: (id: string, value: string | string[]) => void
}) {
  const base = useId()
  return (
    <div className="space-y-2.5">
      {fields.map((field) => {
        const value = values[field.id]
        const max =
          field.kind === 'short_text' || field.kind === 'long_text' ? (field.max_length ?? TEXT_MAX[field.kind]) : null
        return (
          <div key={field.id} className="space-y-1" id={`${base}-${field.id}`}>
            <p className="flex items-baseline justify-between text-meta text-muted-foreground">
              <span>
                {field.label}
                {field.required ? '' : ' (optional)'}
              </span>
              {max !== null && (
                <span>
                  {String(typeof value === 'string' ? value.length : 0)} / {String(max)}
                </span>
              )}
            </p>
            <FieldInput
              field={field}
              value={value}
              onChange={(next) => {
                onChange(field.id, next)
              }}
            />
          </div>
        )
      })}
    </div>
  )
}
