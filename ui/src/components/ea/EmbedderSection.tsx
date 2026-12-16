import type { SearchEmbedderSaved, SearchEmbedderStatus, SearchEmbedderTest } from '@seti/shared'
import { FlaskConical, RotateCcw, Save } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiPost, apiPut, apiRequest, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useLeaveGuard } from '@/hooks/useLeaveGuard'
import { toast } from '@/lib/toast'
import { SettingRow } from '@/panels/settings/layout'
import { bodyOf, draftOf, inUseText, isDirty, privacyText, type EmbedderDraft } from './embedder-form'

const PATH = '/search/embedder'

type Outcome = { ok: boolean; text: string } | null

function useEmbedder() {
  const [status, setStatus] = useState<SearchEmbedderStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    apiGet<SearchEmbedderStatus>(PATH).then(
      (loaded) => {
        if (live) {
          setStatus(loaded)
        }
      },
      (e: unknown) => {
        if (live) {
          setError(errorText(e))
        }
      },
    )
    return () => {
      live = false
    }
  }, [])
  return { status, setStatus, error }
}

interface FieldProps {
  label: string
  description: string
  value: string
  placeholder: string
  busy: boolean
  secret?: boolean
  onChange: (value: string) => void
}

function Field({ label, description, value, placeholder, busy, secret = false, onChange }: FieldProps) {
  return (
    <SettingRow label={label} stack description={description}>
      <Input
        aria-label={label}
        type={secret ? 'password' : 'text'}
        autoComplete="off"
        spellCheck={false}
        className="w-72 max-md:w-full"
        placeholder={placeholder}
        value={value}
        disabled={busy}
        onChange={(event) => {
          onChange(event.target.value)
        }}
      />
    </SettingRow>
  )
}

const keyDescription = (status: SearchEmbedderStatus) =>
  status.stored?.key_set === true
    ? 'Set. Left empty, the saved key stays while the host does; type a new one to replace it.'
    : "Left empty, Seti uses the EA provider's key for the same host, or none for a server on this machine."

interface ActionProps {
  busy: boolean
  dirty: boolean
  saved: boolean
  onSave: () => void
  onTest: () => void
  onRemove: () => void
}

function Actions({ busy, dirty, saved, onSave, onTest, onRemove }: ActionProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-3">
      <Button type="button" size="sm" disabled={busy || !dirty} onClick={onSave}>
        <Save />
        Save
      </Button>
      <Hint text="Embeds one short sentence with these settings">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onTest}>
          <FlaskConical />
          Test
        </Button>
      </Hint>
      {saved && (
        <Hint text="Delete the saved endpoint and key">
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onRemove}>
            <RotateCcw />
            Remove
          </Button>
        </Hint>
      )}
      <span className="text-muted-foreground">
        A new model or length embeds every document again in the background.
      </span>
    </div>
  )
}

/**
 * The embeddings endpoint search uses: any OpenAI-compatible base URL, model, length and a
 * write-only key. `onChanged` reloads the index state after a save or removal.
 */
export function EmbedderSection({ onChanged }: { onChanged: () => void }) {
  const { status, setStatus, error } = useEmbedder()
  const stored = status?.stored ?? null
  const [draft, setDraft] = useState<EmbedderDraft>(draftOf(null))
  const [shown, setShown] = useState<SearchEmbedderStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Outcome>(null)
  if (shown !== status) {
    setShown(status)
    setDraft(draftOf(stored))
  }
  const dirty = status !== null && isDirty(draft, stored)
  useLeaveGuard(dirty && draft.key !== '')
  const change = useCallback((next: Partial<EmbedderDraft>) => {
    setDraft((prev) => ({ ...prev, ...next }))
    setOutcome(null)
  }, [])

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    try {
      await action()
    } catch (e) {
      const text = errorText(e)
      setOutcome({ ok: false, text })
      toast.error(text)
    } finally {
      setBusy(false)
    }
  }
  const finish = (saved: SearchEmbedderSaved, done: string) => {
    setStatus(saved.status)
    const text = saved.reembedding ? `${done} Seti embeds every document again in the background.` : done
    setOutcome({ ok: true, text })
    toast.success(text)
    onChanged()
  }

  if (status === null) {
    return error === null ? null : <p className="border-b border-border px-3 py-2 text-destructive">{error}</p>
  }
  return (
    <>
      <p data-testid="embedder-sent" className="border-b border-border px-3 py-2">
        {privacyText(status)}
      </p>
      <SettingRow label="In use" stack description="The endpoint that embeds new documents and each search query.">
        <span data-testid="embedder-in-use">{inUseText(status)}</span>
      </SettingRow>
      <Field
        label="Base URL"
        description="Any OpenAI-compatible endpoint; Seti calls its /embeddings path."
        value={draft.baseUrl}
        placeholder="https://embeddings.example.com/v1"
        busy={busy}
        onChange={(baseUrl) => {
          change({ baseUrl })
        }}
      />
      <Field
        label="Model"
        description="The model, or the deployment name the endpoint gives it."
        value={draft.model}
        placeholder="Model or deployment"
        busy={busy}
        onChange={(model) => {
          change({ model })
        }}
      />
      <Field
        label="Dimensions"
        description="The vector length to ask for, at most 2000. Empty sends none and keeps the model's own."
        value={draft.dimensions}
        placeholder="Model's own"
        busy={busy}
        onChange={(dimensions) => {
          change({ dimensions })
        }}
      />
      <Field
        label="Key"
        description={keyDescription(status)}
        value={draft.key}
        placeholder={stored?.key_set === true ? 'Replace' : 'Paste'}
        busy={busy}
        secret
        onChange={(key) => {
          change({ key })
        }}
      />
      <Actions
        busy={busy}
        dirty={dirty}
        saved={stored !== null}
        onSave={() => {
          void run(async () => {
            finish(await apiPut<SearchEmbedderSaved>(PATH, bodyOf(draft)), 'Endpoint saved.')
          })
        }}
        onTest={() => {
          void run(async () => {
            const answer = await apiPost<SearchEmbedderTest>(`${PATH}/test`, bodyOf(draft))
            setOutcome({ ok: answer.ok, text: answer.ok ? `Works: ${answer.message}` : answer.message })
          })
        }}
        onRemove={() => {
          void run(async () => {
            finish(await apiRequest<SearchEmbedderSaved>('DELETE', PATH), 'Endpoint removed.')
          })
        }}
      />
      {outcome !== null && (
        <p
          role={outcome.ok ? 'status' : 'alert'}
          data-testid="embedder-outcome"
          className="border-b border-border px-3 py-2 break-words"
        >
          {outcome.text}
        </p>
      )}
    </>
  )
}
