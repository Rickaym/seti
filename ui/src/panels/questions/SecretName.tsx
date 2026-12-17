import type { Question } from '@seti/shared'
import { KeyRound, Pencil } from 'lucide-react'
import { useState } from 'react'
import { Hint } from '@/components/Hint'
import { InlineEdit } from '@/components/InlineEdit'
import { Button } from '@/components/ui/button'
import { nameProblem, renameable } from '@/panels/questions/secret-name'

interface SecretNameProps {
  question: Question
  /** The name the value goes under: the agent's, or the one the user chose. */
  name: string
  onName: (name: string) => void
  /** Why Seti refused the last send of this secret, or null. */
  refused: string | null
  headingId: string
}

/** The longest variable name a connection takes. */
const NAME_MAX = 63

/**
 * The secret's variable name as its card's heading. On a first ask a pencil turns it into a
 * field, so the user can save the value under another name; Seti tells the agent that name.
 */
export function SecretName({ question, name, onName, refused, headingId }: SecretNameProps) {
  const [editing, setEditing] = useState(false)
  const asked = question.secret?.name ?? question.header
  const problem = name === asked ? null : nameProblem(name)
  const note = problem ?? refused
  return (
    <div className="space-y-1">
      <div className="flex min-w-0 items-center gap-1.5">
        <h3 id={headingId} className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-muted-foreground">
          <KeyRound aria-hidden className="size-3.5 shrink-0" />
          <span>Secret</span>
          {!editing && <span className="font-mono break-all text-foreground">{name}</span>}
        </h3>
        {editing && (
          <InlineEdit
            value={name}
            label="Variable name"
            maxLength={NAME_MAX}
            className="h-7 flex-1 font-mono"
            onDone={(next) => {
              setEditing(false)
              if (next !== null) {
                onName(next)
              }
            }}
          />
        )}
        {!editing && renameable(question) && (
          <Hint text="Rename: save the value under another variable name; Seti tells the agent the new name">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Rename ${name}`}
              className="relative shrink-0 touch-hit text-muted-foreground"
              onClick={() => {
                setEditing(true)
              }}
            >
              <Pencil />
            </Button>
          </Hint>
        )}
      </div>
      {name !== asked && (
        <p className="text-xs text-muted-foreground">
          The agent asked for <span className="font-mono break-all">{asked}</span>; Seti tells it the new name.
        </p>
      )}
      {note !== null && (
        <p role="alert" className="text-xs break-words text-destructive">
          {note}
        </p>
      )}
    </div>
  )
}
