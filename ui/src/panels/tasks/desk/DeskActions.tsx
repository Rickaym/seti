import { DESK_ICONS, DESK_LIMITS, type DeskAction, type DeskIcon } from '@seti/shared'
import { Plus, Trash2 } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { OptionSelect } from '@/components/OptionSelect'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { DESK_ICON_GLYPHS, newAction, type FieldDraft } from './desk-draft'

const ICON_CHOICES = DESK_ICONS.map((icon) => ({ value: icon, label: icon.charAt(0).toUpperCase() + icon.slice(1) }))

interface ActionRowProps {
  action: DeskAction
  fields: readonly FieldDraft[]
  onChange: (next: DeskAction) => void
  onRemove: () => void
}

/** The fields an action asks for, as chips that press on and off. */
function FieldChips({ action, fields, onChange }: Omit<ActionRowProps, 'onRemove'>) {
  if (fields.length === 0) {
    return <p className="text-meta text-muted-foreground">One tap sends it; add fields below to ask for more.</p>
  }
  const full = action.fields.length >= DESK_LIMITS.fieldsPerAction
  return (
    <div
      role="group"
      aria-label={`Fields of ${action.label === '' ? 'the new action' : action.label}`}
      className="flex flex-wrap gap-1.5"
    >
      {fields.map((field) => {
        const on = action.fields.includes(field.id)
        return (
          <Button
            key={field.id}
            type="button"
            size="xs"
            variant="outline"
            aria-pressed={on}
            disabled={!on && full}
            className={cn(
              'rounded-full pointer-coarse:min-h-11',
              on && 'border-primary/40 bg-primary/10 text-foreground',
            )}
            onClick={() => {
              const next = on ? action.fields.filter((id) => id !== field.id) : [...action.fields, field.id]
              onChange({ ...action, fields: next })
            }}
          >
            {field.label === '' ? 'New field' : field.label}
          </Button>
        )
      })}
    </div>
  )
}

function ActionRow({ action, fields, onChange, onRemove }: ActionRowProps) {
  const name = action.label === '' ? 'New action' : action.label
  const Glyph = DESK_ICON_GLYPHS[action.icon]
  return (
    <li aria-label={name} className="space-y-2 rounded-[12px] border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <OptionSelect
          label={`Icon of ${name}`}
          size="sm"
          icon={<Glyph />}
          value={action.icon}
          choices={ICON_CHOICES}
          onChange={(icon) => {
            onChange({ ...action, icon: icon as DeskIcon })
          }}
        />
        <Input
          aria-label="Action label"
          placeholder="Label, such as Ask a question"
          className="h-8 min-w-40 flex-1"
          value={action.label}
          maxLength={40}
          onChange={(e) => {
            onChange({ ...action, label: e.target.value })
          }}
        />
        <Hint text={`Remove ${name}`}>
          <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${name}`} onClick={onRemove}>
            <Trash2 />
          </Button>
        </Hint>
      </div>
      <Input
        aria-label={`Hint of ${name}`}
        placeholder="Hint people see on it, optional"
        className="h-8"
        value={action.hint}
        maxLength={DESK_LIMITS.hint}
        onChange={(e) => {
          onChange({ ...action, hint: e.target.value })
        }}
      />
      <FieldChips action={action} fields={fields} onChange={onChange} />
    </li>
  )
}

interface DeskActionsProps {
  actions: readonly DeskAction[]
  fields: readonly FieldDraft[]
  onChange: (index: number, next: DeskAction) => void
  onAdd: (action: DeskAction) => void
  onRemove: (index: number) => void
}

/** The actions people pick from, like a bot's commands, each with the fields it asks for. */
export function DeskActions({ actions, fields, onChange, onAdd, onRemove }: DeskActionsProps) {
  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {actions.map((action, index) => (
          <ActionRow
            key={action.id}
            action={action}
            fields={fields}
            onChange={(next) => {
              onChange(index, next)
            }}
            onRemove={() => {
              onRemove(index)
            }}
          />
        ))}
      </ul>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={actions.length >= DESK_LIMITS.actions}
        onClick={() => {
          onAdd(newAction(actions.map((action) => action.id)))
        }}
      >
        <Plus />
        Action
      </Button>
    </div>
  )
}
