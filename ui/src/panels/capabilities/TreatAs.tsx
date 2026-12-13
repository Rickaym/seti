import {
  isModService,
  MCP_MARK_NOTE,
  MCP_SLACK_CLIENT_NOTE,
  modMarkNote,
  type MarkChoice,
  type MarkField,
  type MarkFields,
  type McpMark,
  type McpMarkInput,
  type MessagingCallKind,
  type MessagingTools,
  type ModService,
} from '@seti/shared'
import { MessagesSquare } from 'lucide-react'
import { useState } from 'react'
import { Hint } from '@/components/Hint'
import { OptionSelect } from '@/components/OptionSelect'
import { CrudEditDialog, Field } from '@/components/crud/CrudForm'
import { Button } from '@/components/ui/button'
import { MarkFieldRows, MarkToolRows } from './MarkFieldsEditor'

const CHOICE_LABELS: Record<Exclude<MarkChoice, ModService>, string> = {
  slack: 'Slack',
  mail: 'Mail',
  whatsapp: 'WhatsApp',
  'slack-client': 'Slack client',
}

/** A choice as the list names it; a mod's service by its label and the mod's name. */
function choiceLabel(mark: McpMark, choice: MarkChoice): string {
  if (!isModService(choice)) {
    return CHOICE_LABELS[choice]
  }
  const found = mark.mod_choices.find((one) => one.service === choice)
  return found === undefined ? choice : `${found.label} (${found.mod})`
}

const isChoice = (mark: McpMark, value: string): value is MarkChoice =>
  value in CHOICE_LABELS || mark.mod_choices.some((one) => one.service === value)

/** Whether the choice sorts the tools itself, so the dialog asks for no tools or arguments. */
const sortsItself = (choice: MarkChoice | '') => choice === 'slack-client' || isModService(choice)

function noteOf(mark: McpMark, choice: MarkChoice | ''): string {
  if (choice === '') {
    return 'Its calls show their own fields, and Seti follows no threads it starts.'
  }
  if (choice === 'slack-client') {
    return MCP_SLACK_CLIENT_NOTE
  }
  if (!isModService(choice)) {
    return MCP_MARK_NOTE
  }
  const found = mark.mod_choices.find((one) => one.service === choice)
  return found === undefined ? MCP_MARK_NOTE : modMarkNote(found)
}

function hintOf(mark: McpMark): string {
  if (mark.state === 'changed') {
    return 'Its command or URL changed after you chose, so the choice no longer applies. Choose again.'
  }
  if (mark.state === 'off' || mark.service === null) {
    return 'Treat this server as Slack, mail or WhatsApp: Seti then holds each of its sends with a send card.'
  }
  return `Treated as ${choiceLabel(mark, mark.service)}. ${noteOf(mark, mark.service)}`
}

/** A tool name a mark can hold; any other tool stays unsorted, so it waits as a send. */
const SAVABLE = /^[A-Za-z0-9_.-]{1,128}$/

const savable = (mark: McpMark) => mark.offered.filter((tool) => SAVABLE.test(tool.name))

/** What each tool does: as the stored mark sorted it, else as Seti suggests. */
function startingKinds(mark: McpMark): Record<string, MessagingCallKind> {
  const kinds: Record<string, MessagingCallKind> = Object.fromEntries(
    savable(mark).map((tool) => [tool.name, tool.suggested]),
  )
  for (const kind of ['manage', 'read', 'thread', 'send'] as const) {
    for (const name of mark.tools?.[kind] ?? []) {
      kinds[name] = kind
    }
  }
  return kinds
}

function toolsOf(kinds: Readonly<Record<string, MessagingCallKind>>): Record<keyof MessagingTools, string[]> {
  const named = (kind: MessagingCallKind) => Object.keys(kinds).filter((name) => kinds[name] === kind)
  return { send: named('send'), read: named('read'), thread: named('thread'), manage: named('manage') }
}

function inputOf(choice: MarkChoice, kinds: Record<string, MessagingCallKind>, fields: MarkFields): McpMarkInput {
  if (choice === 'slack-client' || isModService(choice)) {
    return { service: choice }
  }
  const kept = Object.entries(fields).filter(
    ([field, value]) => value !== '' && (choice === 'mail' || field !== 'subject'),
  )
  return { service: choice, tools: toolsOf(kinds), fields: Object.fromEntries(kept) }
}

/** Picks the service, then confirms what each tool does and which arguments a send uses. */
function TreatAsDialog({
  mark,
  onClose,
  onSave,
}: {
  mark: McpMark
  onClose: () => void
  onSave: (input: McpMarkInput | null) => Promise<void>
}) {
  const [choice, setChoice] = useState<MarkChoice | ''>(mark.service ?? '')
  const [kinds, setKinds] = useState(() => startingKinds(mark))
  const [fields, setFields] = useState<MarkFields>(() => (mark.service === null ? mark.suggested_fields : mark.fields))
  const [saving, setSaving] = useState(false)
  const listed = savable(mark)
  const skipped = mark.offered.length - listed.length
  const offered = new Set(listed.map((tool) => tool.name))
  const tools = [
    ...listed,
    ...Object.keys(kinds)
      .filter((name) => !offered.has(name))
      .map((name) => ({ name, description: '' })),
  ]
  const builtIn = (Object.keys(CHOICE_LABELS) as MarkChoice[]).filter(
    (one) => one !== 'slack-client' || mark.client || mark.service === 'slack-client',
  )
  const choices = [...builtIn, ...mark.mod_choices.map((one) => one.service)].map((one) => ({
    value: one,
    label: choiceLabel(mark, one),
  }))

  const save = async () => {
    setSaving(true)
    await onSave(choice === '' ? null : inputOf(choice, kinds, fields))
    setSaving(false)
  }

  return (
    <CrudEditDialog open title={`Treat ${mark.name} as`} onCancel={onClose} onSave={() => void save()} saving={saving}>
      <Field label="Service" full>
        <OptionSelect
          label="Service"
          className="w-full"
          value={choice}
          choices={[{ value: '', label: 'Generic' }, ...choices]}
          onChange={(value) => {
            setChoice(isChoice(mark, value) ? value : '')
          }}
        />
      </Field>
      <p className="col-span-full text-xs text-muted-foreground" data-testid="treat-as-note">
        {noteOf(mark, choice)}
      </p>
      {choice !== '' && !sortsItself(choice) && (
        <>
          <Field label="Tools" full>
            <MarkToolRows
              tools={tools}
              kinds={kinds}
              onChange={(name, kind) => {
                setKinds((prev) => ({ ...prev, [name]: kind }))
              }}
            />
            {skipped > 0 && (
              <p className="text-xs text-muted-foreground" data-testid="treat-as-skipped">
                {skipped === 1 ? '1 tool has a name' : `${String(skipped)} tools have names`} Seti cannot save, so it
                stays unsorted and waits as a send.
              </p>
            )}
          </Field>
          <MarkFieldRows
            mail={choice === 'mail'}
            names={mark.arguments}
            fields={fields}
            onChange={(field: MarkField, value: string) => {
              setFields((prev) => ({ ...prev, [field]: value }))
            }}
          />
        </>
      )}
    </CrudEditDialog>
  )
}

/** The Treat as choice on a server's row, which only the user sets. */
export function TreatAsButton({
  mark,
  onSave,
}: {
  mark: McpMark
  onSave: (input: McpMarkInput | null) => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Hint text={hintOf(mark)} side="left">
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="mr-2"
          aria-label={`Treat ${mark.name} as`}
          onClick={() => {
            setOpen(true)
          }}
        >
          <MessagesSquare />
          Treat as
        </Button>
      </Hint>
      {open && (
        <TreatAsDialog
          mark={mark}
          onClose={() => {
            setOpen(false)
          }}
          onSave={async (input) => {
            if (input === null && mark.service === null) {
              setOpen(false)
              return
            }
            if (await onSave(input)) {
              setOpen(false)
            }
          }}
        />
      )}
    </>
  )
}
