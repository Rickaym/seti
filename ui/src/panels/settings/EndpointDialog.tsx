import { DEFAULT_CONTEXT_K, modelEndpointEdit, modelEndpointInput, type ModelEndpoint } from '@seti/shared'
import { Image, Plus, Save } from 'lucide-react'
import { useState } from 'react'
import { apiPost, apiPut, errorText } from '@/api'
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

type TextField = Exclude<keyof Draft, 'images'>

const EMPTY: Draft = { name: '', base_url: '', model: '', key: '', context_k: String(DEFAULT_CONTEXT_K), images: false }

const TEXT_FIELDS: { field: TextField; label: string; placeholder: string; secret?: true }[] = [
  { field: 'name', label: 'Name', placeholder: 'onprem' },
  { field: 'base_url', label: 'Base URL', placeholder: 'https://llm.example.com/v1' },
  { field: 'model', label: 'Model', placeholder: 'The model id the server names' },
  { field: 'key', label: 'Key', placeholder: 'Any text for a server that takes none', secret: true },
  { field: 'context_k', label: 'Context (k tokens)', placeholder: String(DEFAULT_CONTEXT_K) },
]

const KEEP_KEY = 'Leave empty to keep the current key'

/** The form of an endpoint being edited: its settings as they are, and no key. */
const draftOf = (endpoint: ModelEndpoint | undefined): Draft =>
  endpoint === undefined
    ? EMPTY
    : {
        name: endpoint.name,
        base_url: endpoint.base_url,
        model: endpoint.model,
        key: '',
        context_k: String(endpoint.context_k),
        images: endpoint.images,
      }

/** When a change reaches the agents already on the endpoint's model. */
const whenAgentsTakeIt = (agents: number) =>
  `${String(agents)} ${agents === 1 ? 'agent runs' : 'agents run'} on this model. Changes reach each at its next turn; a new key or host applies at once.`

/** Adds or changes an OpenAI-compatible endpoint; the key goes to Seti, never back. */
export function EndpointDialog({ endpoint, onClose }: { endpoint?: ModelEndpoint; onClose: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(endpoint))
  const [busy, setBusy] = useState(false)
  const editing = endpoint !== undefined
  const set = (field: keyof Draft, value: string | boolean) => {
    setDraft((before) => ({ ...before, [field]: value }))
  }
  const submit = async () => {
    const body = { ...draft, context_k: Number(draft.context_k) }
    const parsed = editing ? modelEndpointEdit.safeParse(body) : modelEndpointInput.safeParse(body)
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? 'Check the endpoint')
      return
    }
    setBusy(true)
    try {
      const saved = editing
        ? await apiPut<ModelEndpoint>(`/runtimes/endpoints/${encodeURIComponent(endpoint.name)}`, parsed.data)
        : await apiPost<ModelEndpoint>('/runtimes/endpoints', parsed.data)
      toast.success(`${editing ? 'Saved' : 'Added'} ${saved.name}`)
      refreshRuntimes()
      onClose()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const required = TEXT_FIELDS.filter(({ field }) => !(editing && field === 'key'))
  return (
    <CrudEditDialog
      open
      title="Custom endpoint"
      onCancel={onClose}
      onSave={() => void submit()}
      saving={busy}
      canSave={required.every(({ field }) => draft[field].trim() !== '')}
      saveLabel={editing ? 'Save' : 'Add'}
      savingLabel={editing ? 'Saving...' : 'Adding...'}
      saveIcon={editing ? Save : Plus}
    >
      {TEXT_FIELDS.map(({ field, label, placeholder, secret }) => (
        <Field key={field} label={label}>
          <Input
            aria-label={label}
            autoComplete="off"
            type={secret === true ? 'password' : 'text'}
            inputMode={field === 'context_k' ? 'numeric' : undefined}
            placeholder={editing && field === 'key' ? KEEP_KEY : placeholder}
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
      {editing && endpoint.agents > 0 && (
        <p className="col-span-full text-muted-foreground">{whenAgentsTakeIt(endpoint.agents)}</p>
      )}
    </CrudEditDialog>
  )
}
