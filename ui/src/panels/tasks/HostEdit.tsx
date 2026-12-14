import { familyOf, hostPatternCaution, hostPatternMatches } from '@seti/shared'
import { Check, Sparkles, TriangleAlert, X } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { checkHost, type HostEdit } from '@/hooks/useHostEdit'

const ACTION = 'pointer-coarse:h-11'

function Caution({ pattern }: { pattern: string }) {
  const caution = hostPatternCaution(pattern)
  return caution === null ? null : (
    <p className="flex items-start gap-1 text-warning-text">
      <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
      {caution}
    </p>
  )
}

/** Whether the typed host or pattern covers the asked host, or why it cannot be allowed. */
function Preview({ text, asked }: { text: string; asked: string }) {
  const checked = checkHost(text)
  if ('refusal' in checked) {
    return (
      <p role="alert" className="text-meta text-destructive">
        {checked.refusal}
      </p>
    )
  }
  const matches = hostPatternMatches(checked.host, asked)
  const Icon = matches ? Check : X
  return (
    <p
      aria-label="Preview"
      className={`flex items-center gap-1 text-meta ${matches ? 'text-success' : 'text-warning-text'}`}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {matches ? 'Matches' : 'Does not match'} <code className="font-mono break-all">{asked}</code>
    </p>
  )
}

/** The host box the user edits before Allow, with a live preview against the asked host. */
function HostField({
  asked,
  value,
  disabled,
  onChange,
}: {
  asked: string
  value: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  return (
    <div className="flex flex-col gap-1">
      <Input
        aria-label="Host to allow"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        disabled={disabled}
        className={`${ACTION} font-mono`}
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
        }}
      />
      <span className="text-meta text-muted-foreground">
        * stands for any part of the first name, {'{n}'} for digits; the port stays as asked
      </span>
      <Preview text={value} asked={asked} />
    </div>
  )
}

/** A one-tap Allow for every host of the known family the asked host belongs to. */
function FamilySuggestion({
  asked,
  disabled,
  onAllow,
}: {
  asked: string
  disabled: boolean
  onAllow: (pattern: string) => void
}) {
  const family = familyOf(asked)
  if (family === null) {
    return null
  }
  return (
    <div className="flex flex-col gap-0.5">
      <Hint text={`Allow ${family.pattern} in place of ${asked}`}>
        <Button
          size="sm"
          variant="outline"
          className={`${ACTION} self-start`}
          disabled={disabled}
          onClick={() => {
            onAllow(family.pattern)
          }}
        >
          <Sparkles />
          {family.label}
        </Button>
      </Hint>
      <code className="font-mono text-meta break-all text-muted-foreground">{family.pattern}</code>
      <Caution pattern={family.pattern} />
    </div>
  )
}

/** The host box while the user edits a host request, else the family suggestion if one fits. */
export function HostEditor({
  edit,
  disabled,
  onAllow,
}: {
  edit: HostEdit
  disabled: boolean
  onAllow: (pattern: string) => void
}) {
  if (edit.asked === null) {
    return null
  }
  return edit.text === null ? (
    <FamilySuggestion asked={edit.asked} disabled={disabled} onAllow={onAllow} />
  ) : (
    <HostField asked={edit.asked} value={edit.text} disabled={disabled} onChange={edit.setText} />
  )
}
