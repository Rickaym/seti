import { MARK_FIELDS, type MarkField, type MarkFields, type MessagingCallKind } from '@seti/shared'
import { OptionSelect } from '@/components/OptionSelect'
import { Field } from '@/components/crud/CrudForm'
import { Input } from '@/components/ui/input'

const KIND_LABELS: Record<MessagingCallKind, string> = {
  send: 'Send',
  read: 'Read',
  thread: 'Thread',
  manage: 'Manage',
}
const KINDS = Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }))
const isKind = (value: string): value is MessagingCallKind => value in KIND_LABELS

const FIELD_LABELS: Record<MarkField, string> = {
  recipient: 'Recipient',
  thread: 'Thread',
  body: 'Message',
  subject: 'Subject',
  copies: 'Copies',
}

/** One row per tool: its name and description, and what it does, Send for anything unclear. */
export function MarkToolRows({
  tools,
  kinds,
  onChange,
}: {
  tools: readonly { name: string; description: string }[]
  kinds: Readonly<Record<string, MessagingCallKind>>
  onChange: (name: string, kind: MessagingCallKind) => void
}) {
  if (tools.length === 0) {
    return <p className="text-xs text-muted-foreground">Seti has not listed this server&apos;s tools yet.</p>
  }
  return (
    <ul className="divide-y divide-border rounded-md border border-border">
      {tools.map((tool) => (
        <li key={tool.name} className="flex items-center gap-3 px-3 py-2" data-testid="mark-tool">
          <div className="min-w-0 flex-1">
            <div className="font-mono text-xs break-all">{tool.name}</div>
            {tool.description !== '' && (
              <div className="line-clamp-2 text-2xs text-muted-foreground">{tool.description}</div>
            )}
          </div>
          <OptionSelect
            label={`What ${tool.name} does`}
            size="sm"
            className="w-28 shrink-0"
            value={kinds[tool.name] ?? 'send'}
            choices={KINDS}
            onChange={(value) => {
              onChange(tool.name, isKind(value) ? value : 'send')
            }}
          />
        </li>
      ))}
    </ul>
  )
}

/** Which argument holds each part of a send: a choice of the names Seti saw, else a typed name. */
export function MarkFieldRows({
  mail,
  names,
  fields,
  onChange,
}: {
  mail: boolean
  names: readonly string[]
  fields: MarkFields
  onChange: (field: MarkField, value: string) => void
}) {
  const shown = MARK_FIELDS.filter((field) => mail || (field !== 'subject' && field !== 'copies'))
  return (
    <>
      {shown.map((field) => {
        const value = fields[field] ?? ''
        const label = `${FIELD_LABELS[field]} argument`
        const options = [...new Set([...names, ...(value === '' ? [] : [value])])]
        return (
          <Field key={field} label={FIELD_LABELS[field]}>
            {names.length > 0 ? (
              <OptionSelect
                label={label}
                className="w-full"
                value={value}
                choices={[{ value: '', label: 'None' }, ...options.map((name) => ({ value: name, label: name }))]}
                onChange={(next) => {
                  onChange(field, next)
                }}
              />
            ) : (
              <Input
                aria-label={label}
                value={value}
                placeholder="Argument name"
                onChange={(e) => {
                  onChange(field, e.target.value.trim())
                }}
              />
            )}
          </Field>
        )
      })}
    </>
  )
}
