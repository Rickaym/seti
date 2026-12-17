import { DESK_FIELD_KINDS, DESK_LIMITS, type DeskFieldKind } from '@seti/shared'
import { Plus, Trash2 } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { OptionSelect } from '@/components/OptionSelect'
import { FindableTextarea } from '@/components/find/FindableTextarea'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { KIND_LABELS, newField, type FieldDraft } from './desk-draft'

const KIND_CHOICES = DESK_FIELD_KINDS.map((kind) => ({ value: kind, label: KIND_LABELS[kind] }))

const TEXT_MAX: Partial<Record<DeskFieldKind, number>> = {
  short_text: DESK_LIMITS.shortText,
  long_text: DESK_LIMITS.longText,
}

interface FieldRowProps {
  field: FieldDraft
  onChange: (next: FieldDraft) => void
  onRemove: () => void
}

function FieldRow({ field, onChange, onRemove }: FieldRowProps) {
  const name = field.label === '' ? 'New field' : field.label
  const textMax = TEXT_MAX[field.kind]
  return (
    <li aria-label={name} className="space-y-2 rounded-[12px] border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Field label"
          placeholder="Label, such as Start date"
          className="h-8 min-w-40 flex-1"
          value={field.label}
          maxLength={DESK_LIMITS.label}
          onChange={(e) => {
            onChange({ ...field, label: e.target.value })
          }}
        />
        <OptionSelect
          label={`Kind of ${name}`}
          size="sm"
          value={field.kind}
          choices={KIND_CHOICES}
          onChange={(kind) => {
            onChange({ ...field, kind: kind as DeskFieldKind })
          }}
        />
        <span className="flex items-center gap-1.5 text-meta text-muted-foreground">
          <Switch
            aria-label={`${name} is required`}
            checked={field.required}
            onCheckedChange={(required) => {
              onChange({ ...field, required })
            }}
          />
          Required
        </span>
        <Hint text={`Remove ${name}`}>
          <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${name}`} onClick={onRemove}>
            <Trash2 />
          </Button>
        </Hint>
      </div>
      {field.kind === 'choice' && (
        <FindableTextarea
          aria-label={`Options of ${name}`}
          placeholder={'One option a line, such as\nPlatform\nPayments'}
          className="min-h-20 text-ui"
          value={field.options}
          onChange={(e) => {
            onChange({ ...field, options: e.target.value })
          }}
        />
      )}
      {textMax !== undefined && (
        <span className="flex items-center gap-2 text-meta text-muted-foreground">
          Up to
          <Input
            aria-label={`Longest ${name}`}
            type="number"
            min={1}
            max={textMax}
            className="h-8 w-24"
            value={field.max_length ?? ''}
            placeholder={String(textMax)}
            onChange={(e) => {
              const typed = e.target.value === '' ? undefined : Number(e.target.value)
              onChange({ ...field, max_length: typed })
            }}
          />
          characters
        </span>
      )}
    </li>
  )
}

interface DeskFieldsProps {
  fields: readonly FieldDraft[]
  onChange: (index: number, next: FieldDraft) => void
  onAdd: (field: FieldDraft) => void
  onRemove: (index: number) => void
}

/** The fields actions ask for: a label, a kind, whether it is required, and its options or length. */
export function DeskFields({ fields, onChange, onAdd, onRemove }: DeskFieldsProps) {
  return (
    <div className="space-y-2">
      {fields.length === 0 ? (
        <p className="text-meta text-muted-foreground">No fields: every action sends on one tap.</p>
      ) : (
        <ul className="space-y-2">
          {fields.map((field, index) => (
            <FieldRow
              key={field.id}
              field={field}
              onChange={(next) => {
                onChange(index, next)
              }}
              onRemove={() => {
                onRemove(index)
              }}
            />
          ))}
        </ul>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={fields.length >= DESK_LIMITS.fields}
        onClick={() => {
          onAdd(newField(fields.map((field) => field.id)))
        }}
      >
        <Plus />
        Field
      </Button>
    </div>
  )
}
