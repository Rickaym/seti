import type { Question } from '@seti/shared'
import { Ban, KeyRound, Save } from 'lucide-react'
import { useId, useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { SecretInput } from '@/panels/questions/SecretInput'

interface ReplaceSecretFieldProps {
  question: Question
  value: string
  onValue: (value: string) => void
  onDeny: () => void
  onSave: () => void
}

/** A reason longer than this starts as one line, with More to read it all. */
const REASON_LINE = 80

function othersText(others: number, connection: string): string | null {
  if (others === 0) {
    return null
  }
  const agents = others === 1 ? '1 other agent uses' : `${String(others)} other agents use`
  return `${agents} ${connection} and gets the new value too.`
}

/** The agent's reason on one line, opened in full on request. */
function ReasonLine({ reason }: { reason: string }) {
  const [open, setOpen] = useState(false)
  const long = reason.length > REASON_LINE
  return (
    <div className="flex items-start gap-1.5">
      <p className={open || !long ? 'min-w-0 flex-1 text-sm break-words' : 'min-w-0 flex-1 truncate text-sm'}>
        {reason}
      </p>
      {long && (
        <Button
          variant="link"
          size="xs"
          aria-expanded={open}
          className="h-auto shrink-0 p-0 pointer-coarse:min-h-11"
          onClick={() => {
            setOpen((prev) => !prev)
          }}
        >
          {open ? 'Less' : 'More'}
        </Button>
      )}
    </div>
  )
}

/**
 * An agent's ask for a new value of a variable whose connection holds one: its reason, the
 * connection's hosts, the value field at once, and Save, which replaces the stored value.
 */
export function ReplaceSecretField({ question, value, onValue, onDeny, onSave }: ReplaceSecretFieldProps) {
  const heading = useId()
  const secret = question.secret
  if (secret?.replaces === undefined) {
    return null
  }
  const { name, hosts, reason, replaces } = secret
  const others = othersText(replaces.others, replaces.connection)
  return (
    <section aria-labelledby={heading} data-question-id={question.id} className="space-y-2 py-3">
      <h3 id={heading} className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
        <KeyRound aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="break-words">{question.task_title} asks for a new value of</span>
        <span className="font-mono break-all">{name}</span>
      </h3>
      {reason !== undefined && <ReasonLine reason={reason} />}
      <p className="text-xs text-muted-foreground">Seti adds it only on {hosts.join(', ')}; the agent never sees it.</p>
      {others !== null && <p className="text-xs text-muted-foreground">{others}</p>}
      <SecretInput name={name} value={value} onValue={onValue} />
      <div className="flex items-center justify-end gap-2">
        <Hint text="Keep the stored value; the agent goes on without a new one">
          <Button variant="outline" size="sm" className="pointer-coarse:min-h-11" onClick={onDeny}>
            <Ban />
            Deny
          </Button>
        </Hint>
        <Hint text={`Replace the stored value of ${name}; the agent goes on in this turn`}>
          <Button size="sm" className="pointer-coarse:min-h-11" disabled={value === ''} onClick={onSave}>
            <Save />
            Save
          </Button>
        </Hint>
      </div>
    </section>
  )
}
