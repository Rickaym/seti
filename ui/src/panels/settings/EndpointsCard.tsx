import { endpointHost, type ModelEndpoint } from '@seti/shared'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { apiDelete, errorText } from '@/api'
import { CardNote } from '@/components/CardNote'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-context'
import { refreshRuntimes, useRuntimes } from '@/hooks/useRuntimes'
import { toast } from '@/lib/toast'
import { EndpointDialog } from './EndpointDialog'
import { SettingsCard } from './layout'

const ROW = 'flex items-center gap-3 border-b border-border px-3 py-2.5 last:border-b-0'

const detailOf = (endpoint: ModelEndpoint) =>
  [
    endpoint.model,
    endpointHost(endpoint.base_url),
    `${String(endpoint.context_k)}k context`,
    endpoint.images ? 'images' : 'no images',
  ].join(', ')

/** What Edit changes, and when agents already on the model take it. */
function editHint({ name, agents }: ModelEndpoint): string {
  if (agents === 0) {
    return `Change ${name}; its key stays unless you give a new one`
  }
  const who = agents === 1 ? '1 agent runs' : `${String(agents)} agents run`
  return `Change ${name}. ${who} on it; a change reaches each at its next turn`
}

function EndpointRow({ endpoint }: { endpoint: ModelEndpoint }) {
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const remove = async () => {
    const message = `Remove ${endpoint.name}? Seti deletes its key, and agents on it cannot start again until they pick another model.`
    if (!(await confirm({ message, confirmLabel: 'Remove', variant: 'destructive' }))) {
      return
    }
    setBusy(true)
    try {
      await apiDelete(`/runtimes/endpoints/${encodeURIComponent(endpoint.name)}`)
      refreshRuntimes()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={ROW} data-testid="custom-endpoint">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-sm font-medium">{endpoint.name}</span>
        <span className="text-muted-foreground wrap-anywhere">{detailOf(endpoint)}</span>
      </div>
      <Hint text={editHint(endpoint)}>
        <Button
          size="sm"
          variant="ghost"
          className="pointer-coarse:h-11"
          disabled={busy}
          aria-label={`Edit ${endpoint.name}`}
          onClick={() => {
            setEditing(true)
          }}
        >
          <Pencil />
          Edit
        </Button>
      </Hint>
      <Hint text={`Remove ${endpoint.name} and its key`}>
        <Button
          size="sm"
          variant="ghost"
          className="pointer-coarse:h-11"
          disabled={busy}
          aria-label={`Remove ${endpoint.name}`}
          onClick={() => void remove()}
        >
          <Trash2 />
          Remove
        </Button>
      </Hint>
      {editing && (
        <EndpointDialog
          endpoint={endpoint}
          onClose={() => {
            setEditing(false)
          }}
        />
      )}
    </div>
  )
}

/**
 * The user's own OpenAI-compatible endpoints, which Codex agents may run on: unproven, so each
 * model says so where it is picked; the key stays with Seti.
 */
export function EndpointsCard() {
  const runtimes = useRuntimes().data
  const [adding, setAdding] = useState(false)
  const endpoints = runtimes?.endpoints ?? []
  const codexOn = runtimes?.codex.settings.enabled === true
  return (
    <SettingsCard
      title="Custom endpoints"
      actions={
        <Hint text="Add an OpenAI-compatible server of your own">
          <Button
            size="sm"
            variant="outline"
            className="pointer-coarse:h-11"
            onClick={() => {
              setAdding(true)
            }}
          >
            <Plus />
            Add
          </Button>
        </Hint>
      }
    >
      <p className="border-b border-border px-3 py-2.5 text-muted-foreground">
        Codex agents can run on a server of yours that speaks the Responses API. Seti has not proven these models, so
        some features may not work. Only agents on the model reach its host, and Seti adds the key there; the agent
        never holds it.
        {codexOn ? '' : ' Turn Codex on to use one.'}
      </p>
      {endpoints.length === 0 ? (
        <CardNote>None yet.</CardNote>
      ) : (
        endpoints.map((endpoint) => <EndpointRow key={endpoint.id} endpoint={endpoint} />)
      )}
      {adding && (
        <EndpointDialog
          onClose={() => {
            setAdding(false)
          }}
        />
      )}
    </SettingsCard>
  )
}
