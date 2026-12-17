import { DESK_LIMITS, type Desk, type DeskAction } from '@seti/shared'
import { useState } from 'react'
import { apiPut, errorText } from '@/api'
import { CrudEditDialog, Field } from '@/components/crud/CrudForm'
import { FindableTextarea } from '@/components/find/FindableTextarea'
import { Input } from '@/components/ui/input'
import { toast } from '@/lib/toast'
import { DeskActions } from './DeskActions'
import { DeskFields } from './DeskFields'
import { definitionOf, draftOf, EMPTY_DRAFT, idFrom, type DeskDraft, type FieldDraft } from './desk-draft'

/** A field's new label; a field not saved yet takes an id from it, and its actions follow. */
function relabel(draft: DeskDraft, index: number, next: FieldDraft, saved: ReadonlySet<string>): DeskDraft {
  const before = draft.fields[index]
  if (before === undefined) {
    return draft
  }
  const others = draft.fields.filter((_, at) => at !== index).map((field) => field.id)
  const id = saved.has(before.id) || next.label === before.label ? before.id : idFrom(next.label, others)
  const swap = (ids: readonly string[]) => ids.map((ref) => (ref === before.id ? id : ref))
  return {
    ...draft,
    fields: draft.fields.map((field, at) => (at === index ? { ...next, id } : field)),
    actions: draft.actions.map((action) => ({ ...action, fields: swap(action.fields) })),
  }
}

function useDeskDraft(desk: Desk | null) {
  const [draft, setDraft] = useState<DeskDraft>(() => (desk === null ? EMPTY_DRAFT : draftOf(desk.definition)))
  const saved = new Set(desk?.definition.fields.map((field) => field.id) ?? [])
  const setAction = (index: number, next: DeskAction) => {
    setDraft((now) => ({ ...now, actions: now.actions.map((action, at) => (at === index ? next : action)) }))
  }
  return {
    draft,
    setText: (key: 'intro' | 'brief', text: string) => {
      setDraft((now) => ({ ...now, [key]: text }))
    },
    fields: {
      onChange: (index: number, next: FieldDraft) => {
        setDraft((now) => relabel(now, index, next, saved))
      },
      onAdd: (field: FieldDraft) => {
        setDraft((now) => ({ ...now, fields: [...now.fields, field] }))
      },
      onRemove: (index: number) => {
        setDraft((now) => {
          const gone = now.fields[index]?.id
          const actions = now.actions.map((action) => ({
            ...action,
            fields: action.fields.filter((id) => id !== gone),
          }))
          return { ...now, fields: now.fields.filter((_, at) => at !== index), actions }
        })
      },
    },
    actions: {
      onChange: setAction,
      onAdd: (action: DeskAction) => {
        setDraft((now) => ({ ...now, actions: [...now.actions, action] }))
      },
      onRemove: (index: number) => {
        setDraft((now) => ({ ...now, actions: now.actions.filter((_, at) => at !== index) }))
      },
    },
  }
}

interface DeskDialogProps {
  taskId: string
  title: string
  /** The desk as read when the dialog opened; null starts a new one. */
  desk: Desk | null
  /** The revision the save replaces: the desk's, an unreadable one's, or null for none stored. */
  revision: number | null
  onSaved: (desk: Desk) => void
  onClose: () => void
}

/** The owner's editor for an agent's desk: intro, actions, fields and the brief, saved whole. */
export function DeskDialog({ taskId, title, desk, revision, onSaved, onClose }: DeskDialogProps) {
  const { draft, setText, fields, actions } = useDeskDraft(desk)
  const [saving, setSaving] = useState(false)
  const save = async () => {
    const made = definitionOf(draft)
    if (!made.ok) {
      toast.error(made.error)
      return
    }
    setSaving(true)
    try {
      const body = { definition: made.definition, revision }
      onSaved(await apiPut<Desk>(`/tasks/${taskId}/desk`, body))
      toast.success('Desk saved')
      onClose()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setSaving(false)
    }
  }
  return (
    <CrudEditDialog
      open
      wide
      title={`Desk of ${title}`}
      onCancel={onClose}
      onSave={() => void save()}
      saving={saving}
      canSave={draft.actions.length > 0}
    >
      <p className="col-span-full text-meta text-muted-foreground">
        The form people will use this agent through: the actions they pick, the fields each asks for, and your brief for
        the agent. People cannot use it yet.
      </p>
      <Field label="Intro" full>
        <Input
          aria-label="Intro"
          placeholder="One line above the conversation, such as Your first weeks, one step at a time"
          value={draft.intro}
          maxLength={DESK_LIMITS.intro}
          onChange={(e) => {
            setText('intro', e.target.value)
          }}
        />
      </Field>
      <Field label="Actions">
        <DeskActions actions={draft.actions} fields={draft.fields} {...actions} />
      </Field>
      <Field label="Fields">
        <DeskFields fields={draft.fields} {...fields} />
      </Field>
      <Field label="Brief" full>
        <FindableTextarea
          aria-label="Brief"
          className="max-h-[40vh] min-h-28 text-ui"
          placeholder="What the desk is for and how to answer, such as: help new joiners through their first two weeks"
          value={draft.brief}
          maxLength={DESK_LIMITS.brief}
          onChange={(e) => {
            setText('brief', e.target.value)
          }}
        />
      </Field>
    </CrudEditDialog>
  )
}
