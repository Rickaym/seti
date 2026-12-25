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
import { Unfold } from '@/components/motion/Unfold'
import { Button } from '@/components/ui/button'
import { prefersReducedMotion, UNFOLD_STYLE } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { DeskFields } from './DeskFields'
import { sendToDesk } from './desk-send'
import { chipClass } from './desk-style'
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
      className={chipClass(picked)}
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

/** Send, sliding in beside the chips once an action is picked and out again after. */
function SendReveal({ shown, disabled }: { shown: boolean; disabled: boolean }) {
  return (
    <div
      data-send-reveal={shown ? 'open' : 'closed'}
      inert={!shown}
      aria-hidden={!shown || undefined}
      style={UNFOLD_STYLE}
      className={cn(
        'grid transition-[grid-template-columns,opacity] motion-reduce:transition-none',
        shown ? 'grid-cols-[1fr] opacity-100' : 'grid-cols-[0fr] opacity-0',
      )}
    >
      <div className="-my-0.5 min-w-0 overflow-hidden py-0.5">
        <div className="flex pr-0.5 pl-2">
          <Hint text="Send to the agent" side="top">
            <Button
              type="submit"
              aria-label="Send"
              disabled={disabled}
              className="size-8 shrink-0 rounded-[11px] bg-(--agent-send) text-(--agent-send-ink) hover:bg-(--agent-send)/90 disabled:opacity-35 pointer-coarse:size-11 pointer-coarse:rounded-[14px]"
            >
              <ArrowUp className="size-4" />
            </Button>
          </Hint>
        </div>
      </div>
    </div>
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
 * unfolding above them, and Send. People can send nothing the desk does not ask for.
 */
export function DeskForm({ taskId, actions, fields, onSent }: DeskFormProps) {
  const [picked, setPicked] = useState<string | null>(null)
  const [shown, setShown] = useState<string | null>(null)
  const [leaving, setLeaving] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, DeskValues>>({})
  const [busy, setBusy] = useState(false)
  const actionOf = (id: string | null) => actions.find((entry) => entry.id === id)
  const askedOf = (entry: DeskAction | undefined) =>
    entry === undefined ? [] : entry.fields.flatMap((id) => fields.filter((field) => field.id === id))
  const action = actionOf(picked)
  const values = action === undefined ? {} : (drafts[action.id] ?? {})
  const asked = askedOf(action)
  const open = asked.length > 0
  const pick = (id: string) => {
    const next = picked === id ? null : id
    if (askedOf(actionOf(next)).length > 0) {
      if (open && shown !== next && !prefersReducedMotion()) {
        setLeaving(shown)
      }
      setShown(next)
    }
    setPicked(next)
  }
  const send = async () => {
    if (busy || action === undefined || !ready(asked, values)) {
      return
    }
    setBusy(true)
    if (await sendToDesk(taskId, { action: action.id, values: submittedValues(asked, values) })) {
      setDrafts((now) => ({ ...now, [action.id]: {} }))
      setPicked(null)
      onSent()
    }
    setBusy(false)
  }
  const fieldsOf = (entry: DeskAction | undefined) =>
    entry === undefined ? null : (
      <div className="pb-2.5">
        <div data-desk-fields className="max-h-[42dvh] overflow-y-auto overscroll-contain p-1">
          <DeskFields
            fields={askedOf(entry)}
            values={drafts[entry.id] ?? {}}
            onChange={(id, value) => {
              setDrafts((now) => ({ ...now, [entry.id]: { ...now[entry.id], [id]: value } }))
            }}
          />
        </div>
      </div>
    )
  return (
    <div data-composer className="agent-focus shrink-0 px-8 pt-1.5 pb-4.5 max-md:px-2.5 max-md:pb-2">
      <div className="mx-auto max-w-180 space-y-1">
        <form
          aria-label="Desk form"
          className="rounded-3xl bg-surface-raised pt-3 pr-3 pb-2.5 pl-4 shadow-raised focus-within:ring-[3px] focus-within:ring-(--agent-ring) max-md:pt-2.5 max-md:pr-2 max-md:pl-3"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <Unfold
            open={open}
            contentKey={shown}
            ghost={fieldsOf(actionOf(leaving))}
            onGhostGone={() => {
              setLeaving(null)
            }}
            onFolded={() => {
              setShown(null)
            }}
          >
            {fieldsOf(actionOf(shown))}
          </Unfold>
          <div className="flex items-end">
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
                    if (!busy) {
                      pick(entry.id)
                    }
                  }}
                />
              ))}
            </div>
            <SendReveal shown={action !== undefined} disabled={busy || action === undefined || !ready(asked, values)} />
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
