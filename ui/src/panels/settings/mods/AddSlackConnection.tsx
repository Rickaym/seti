import { envFor, VALUE_PLACEHOLDER, type Connection, type ConnectionCreateInput } from '@seti/shared'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { apiPost, errorText } from '@/api'
import { CrudEditDialog, Field } from '@/components/crud/CrudForm'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/lib/toast'
import { ValueInput } from '../connections/ValueInput'

/** The value goes only to Connections. The mod stores the returned ID. */
export function AddSlackConnection({ onCreated }: { onCreated: (row: Connection) => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('slack_threads')
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)
  const close = () => {
    setValue('')
    setOpen(false)
  }
  const save = async () => {
    setSaving(true)
    try {
      const payload: ConnectionCreateInput = {
        name,
        env: envFor(name),
        kind: 'key',
        hosts: ['slack.com'],
        header: { name: 'Authorization', template: `Bearer ${VALUE_PLACEHOLDER}` },
        values: { value: value.trim() },
        profile_ids: [],
        body: false,
      }
      const row = await apiPost<Connection>('/connections', payload)
      close()
      onCreated(row)
    } catch (e) {
      toast.error('Could not add Slack connection', { description: errorText(e) })
    } finally {
      setSaving(false)
    }
  }
  if (!open) {
    return (
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setOpen(true)
        }}
      >
        <Plus />
        Add Slack connection
      </Button>
    )
  }
  const valid = /^xox[bp]-[\w-]+$/u.test(value.trim())
  return (
    <CrudEditDialog
      open
      title="Add Slack connection"
      onCancel={close}
      onSave={() => void save()}
      saving={saving}
      canSave={name !== '' && valid}
      saveLabel="Add"
      savingLabel="Adding..."
      saveIcon={Plus}
    >
      <Field label="Name" full>
        <Input
          aria-label="Connection name"
          value={name}
          onChange={(e) => {
            setName(e.target.value)
          }}
        />
      </Field>
      <Field label="Slack token" full>
        <ValueInput
          slot="value"
          value={value}
          label="Slack token"
          placeholder="Bot or user token"
          onChange={setValue}
        />
        <span className="text-meta text-muted-foreground">
          Use a bot or user token with history access for the conversations you want to share. File downloads also
          require files:read. Seti stores the token in Connections without assigning it to agent credentials.
        </span>
        {value !== '' && !valid && (
          <span className="text-meta text-destructive">Use a token starting with xoxb- or xoxp-.</span>
        )}
      </Field>
    </CrudEditDialog>
  )
}
