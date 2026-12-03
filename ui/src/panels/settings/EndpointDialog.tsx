import { DEFAULT_CONTEXT_K, modelEndpointInput, type ModelEndpoint } from '@seti/shared'
import { Image, Plus } from 'lucide-react'
import { useState } from 'react'
import { apiPost, errorText } from '@/api'
import { ToggleButton } from '@/components/ToggleButton'
import { CrudEditDialog, Field } from '@/components/crud/CrudForm'
import { Input } from '@/components/ui/input'
import { refreshRuntimes } from '@/hooks/useRuntimes'
import { toast } from '@/lib/toast'

interface Draft {
  name: string
  base_url: string
  model: string
  key: string
  context_k: string
  images: boolean
}

const EMPTY: Draft = { name: '', base_url: '', model: '', key: '', context_k: String(DEFAULT_CONTEXT_K), images: false }

const TEXT_FIELDS: { field: Exclude<keyof Draft, 'images'>; label: string; placeholder: string; secret?: true }[] = [
  { field: 'name', label: 'Name', placeholder: 'onprem' },
  { field: 'base_url', label: 'Base URL', placeholder: 'https://llm.example.com/v1' },
  { field: 'model', label: 'Model', placeholder: 'The model id the server names' },
  { field: 'key', label: 'Key', placeholder: 'Any text for a server that takes none', secret: true },
  { field: 'context_k', label: 'Context (k tokens)', placeholder: String(DEFAULT_CONTEXT_K) },
]

/** Adds an OpenAI-compatible endpoint: the key goes to Seti, which keeps it from the agent. */
export function EndpointDialog({ onClose }: { onClose: () => void }) {
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [busy, setBusy] = useState(false)
  const set = (field: keyof Draft, value: string | boolean) => {
    setDraft((before) => ({ ...before, [field]: value }))
  }
  const submit = async () => {
    const parsed = modelEndpointInput.safeParse({ ...draft, context_k: Number(draft.context_k) })
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? 'Check the endpoint')
      return
    }
    setBusy(true)
    try {
      const added = await apiPost<ModelEndpoint>('/runtimes/endpoints', parsed.data)
      toast.success(`Added ${added.name}`)
      refreshRuntimes()
      onClose()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <CrudEditDialog
      open
      title="Custom endpoint"
      onCancel={onClose}
      onSave={() => void submit()}
      saving={busy}
      canSave={TEXT_FIELDS.every(({ field }) => draft[field].trim() !== '')}
      saveLabel="Add"
      savingLabel="Adding..."
      saveIcon={Plus}
    >
      {TEXT_FIELDS.map(({ field, label, placeholder, secret }) => (
        <Field key={field} label={label}>
          <Input
            aria-label={label}
            autoComplete="off"
            type={secret === true ? 'password' : 'text'}
            inputMode={field === 'context_k' ? 'numeric' : undefined}
            placeholder={placeholder}
            value={draft[field]}
            onChange={(event) => {
              set(field, event.target.value)
            }}
          />
        </Field>
      ))}
      <Field label="Images">
        <ToggleButton
          pressed={draft.images}
          onPressedChange={(on) => {
            set('images', on)
          }}
          icon={Image}
          label="Images"
          hint={draft.images ? 'The model reads images' : 'Off: Seti leaves images out and says so'}
        />
      </Field>
    </CrudEditDialog>
  )
}
