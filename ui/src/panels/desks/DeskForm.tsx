import { DESK_ICONS, type DeskAction, type DeskField, type DeskIcon } from '@seti/shared'
import {
  ArrowUp,
  CalendarDays,
  Info,
  ListChecks,
  Mail,
  MessageCircleQuestion,
  Rocket,
  Star,
  User,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { DeskFields } from './DeskFields'
import { sendToDesk } from './desk-send'
import { ready, submittedValues, type DeskValues } from './desk-values'

const ICONS: Readonly<Record<DeskIcon, LucideIcon>> = {
  question: MessageCircleQuestion,
  rocket: Rocket,
  checklist: ListChecks,
  calendar: CalendarDays,
  info: Info,
  person: User,
  mail: Mail,
  star: Star,
}

const iconKey = (icon: string): DeskIcon =>
  (DESK_ICONS as readonly string[]).includes(icon) ? (icon as DeskIcon) : 'question'

function ActionChip({ action, picked, onPick }: { action: DeskAction; picked: boolean; onPick: () => void }) {
  const Icon = ICONS[iconKey(action.icon)]
  const chip = (
    <Button
      type="button"
      size="sm"
      variant="outline"
      aria-pressed={picked}
      className={cn(
        'h-8 shrink-0 rounded-full px-3 pointer-coarse:min-h-11',
        picked && 'border-(--agent-hairline) bg-(--agent-faint) text-foreground',
      )}
      onClick={onPick}
    >
      <Icon />
      {action.label}
    </Button>
  )
  return action.hint === '' ? (
    chip
  ) : (
    <Hint text={action.hint} side="top">
      {chip}
    </Hint>
  )
}

interface DeskFormProps {
  taskId: string
  actions: readonly DeskAction[]
  fields: readonly DeskField[]
  onSent: () => void
}

/**
 * The form in place of the message box: the desk's actions as chips, the picked one's fields
 * above them, and Send. People can send nothing the desk does not ask for.
 */
export function DeskForm({ taskId, actions, fields, onSent }: DeskFormProps) {
  const [picked, setPicked] = useState(actions[0]?.id ?? '')
  const [values, setValues] = useState<DeskValues>({})
  const [busy, setBusy] = useState(false)
  const action = actions.find((entry) => entry.id === picked) ?? actions[0]
  const asked = action === undefined ? [] : action.fields.flatMap((id) => fields.filter((field) => field.id === id))
  const send = async () => {
    if (action === undefined) {
      return
    }
    setBusy(true)
    if (await sendToDesk(taskId, { action: action.id, values: submittedValues(asked, values) })) {
      setValues({})
      onSent()
    }
    setBusy(false)
  }
  return (
    <div className="shrink-0 px-8 pt-1.5 pb-4.5 max-md:px-2.5 max-md:pb-2">
      <div className="mx-auto max-w-180 space-y-1">
        <form
          aria-label="Desk form"
          className="space-y-2.5 rounded-[22px] border border-input bg-card pt-3 pr-3 pb-2.5 pl-4 shadow-md max-md:pt-2.5 max-md:pr-2 max-md:pl-3"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          {asked.length > 0 && (
            <DeskFields
              fields={asked}
              values={values}
              onChange={(id, value) => {
                setValues((now) => ({ ...now, [id]: value }))
              }}
            />
          )}
          <div className="flex items-end gap-2">
            <div
              role="group"
              aria-label="Actions"
              className="flex min-w-0 flex-1 flex-wrap gap-1.5 max-md:flex-nowrap max-md:overflow-x-auto max-md:[scrollbar-width:none]"
            >
              {actions.map((entry) => (
                <ActionChip
                  key={entry.id}
                  action={entry}
                  picked={entry.id === action?.id}
                  onPick={() => {
                    setPicked(entry.id)
                    setValues({})
                  }}
                />
              ))}
            </div>
            <Hint text="Send to the agent" side="top">
              <Button
                type="submit"
                aria-label="Send"
                disabled={busy || action === undefined || !ready(asked, values)}
                className="size-8 shrink-0 rounded-[11px] bg-(--agent-send) text-(--agent-send-ink) hover:bg-(--agent-send)/90 disabled:opacity-35 pointer-coarse:size-11 pointer-coarse:rounded-[14px]"
              >
                <ArrowUp className="size-4" />
              </Button>
            </Hint>
          </div>
        </form>
        <p className="flex items-center justify-center gap-1.5 pt-1 text-xs text-muted-foreground">
          <Users className="size-3" aria-hidden />
          Everyone who uses this desk sees this conversation
        </p>
      </div>
    </div>
  )
}
