import type { EaHealth, EaProviderSaved, EaProviderSource, EaProviderStatus, EaProviderTest } from '@seti/shared'
import { FlaskConical, RotateCcw, Save } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiPost, apiPut, apiRequest, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-context'
import { useLeaveGuard } from '@/hooks/useLeaveGuard'
import { toast } from '@/lib/toast'
import { SettingRow, SettingsCard } from '@/panels/settings/layout'
import { ProviderFields } from './ProviderFields'
import { appliedText, bodyOf, draftOf, isDirty, needsKey, type ProviderDraft } from './provider-form'

const PATH = '/ea/provider'

const SOURCE_LABEL: Record<EaProviderSource, string> = { seti: 'Seti settings', host: 'Host file' }

type Outcome = { ok: boolean; text: string } | null

/** The saved provider, reloaded after each change; null until the first answer. */
function useProvider() {
  const [status, setStatus] = useState<EaProviderStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    apiGet<EaProviderStatus>(PATH).then(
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

interface ActionsProps {
  canSave: boolean
  canTest: boolean
  /** Null when nothing is saved, so there is nothing to remove. */
  canRemove: boolean | null
  onSave: () => void
  onTest: () => void
  onRemove: () => void
}

/** Save, Test and Host file, with what saving does said beside them. */
function ProviderActions({ canSave, canTest, canRemove, onSave, onTest, onRemove }: ActionsProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-3">
      <Button type="button" size="sm" disabled={!canSave} onClick={onSave}>
        <Save />
        Save
      </Button>
      <Hint text="Asks the model for one short answer with these settings">
        <Button type="button" variant="outline" size="sm" disabled={!canTest} onClick={onTest}>
          <FlaskConical />
          Test
        </Button>
      </Hint>
      {canRemove !== null && (
        <Hint text="Delete the saved provider and key; the EA goes back to its host file">
          <Button type="button" variant="outline" size="sm" disabled={!canRemove} onClick={onRemove}>
            <RotateCcw />
            Host file
          </Button>
        </Hint>
      )}
      <span className="text-muted-foreground">Saving restarts the EA, which ends a live call.</span>
    </div>
  )
}

interface CardProps {
  /** The running EA's health, which says where it gets its provider; null when it is not running. */
  health: EaHealth | null
  onApplied: () => void
}

const alertOf = (error: string | null, problem: string | null): string | null =>
  error ?? (problem === null ? null : `The EA cannot take provider changes: ${problem}`)

/** Which source the EA uses, from the running EA when it answers, and why it cannot take changes. */
function ProviderSource({
  health,
  status,
  error,
}: {
  health: EaHealth | null
  status: EaProviderStatus | null
  error: string | null
}) {
  const source = health?.provider_source ?? status?.source ?? null
  return (
    <>
      <p className="border-b border-border px-3 py-2 text-muted-foreground">
        The model service the EA thinks with. Saved here, it wins over the EA&apos;s host file on this machine.
      </p>
      <SettingRow label="In use" description="Where the running EA gets its provider.">
        <Badge data-testid="ea-provider-source" variant="outline">
          {source === null ? '-' : SOURCE_LABEL[source]}
        </Badge>
      </SettingRow>
      <AlertLine text={alertOf(error, health?.provider_problem ?? null)} />
    </>
  )
}

function AlertLine({ text }: { text: string | null }) {
  if (text === null) {
    return null
  }
  return (
    <p role="alert" className="border-b border-border px-3 py-2 text-destructive">
      {text}
    </p>
  )
}

function OutcomeLine({ outcome }: { outcome: Outcome }) {
  if (outcome === null) {
    return null
  }
  return (
    <p
      role={outcome.ok ? 'status' : 'alert'}
      data-testid="ea-provider-outcome"
      className="border-t border-border px-3 py-2 break-words"
    >
      {outcome.text}
    </p>
  )
}

/**
 * The EA's model provider, set from any device. The key is write-only; saving or removing
 * restarts the EA, which ends a live call. `running` is where the running EA says it gets it.
 */
export function ProviderCard({ health, onApplied }: CardProps) {
  const confirm = useConfirm()
  const { status, setStatus, error } = useProvider()
  const stored = status?.stored ?? null
  const [draft, setDraft] = useState<ProviderDraft>(draftOf(null))
  const [shown, setShown] = useState<EaProviderStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Outcome>(null)
  if (shown !== status) {
    setShown(status)
    setDraft(draftOf(stored))
  }
  const dirty = status !== null && isDirty(draft, stored)
  useLeaveGuard(dirty)

  const change = useCallback((next: Partial<ProviderDraft>) => {
    setDraft((prev) => ({ ...prev, ...next }))
    setOutcome(null)
  }, [])

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    try {
      await action()
    } catch (e) {
      setOutcome({ ok: false, text: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  const finish = (saved: EaProviderSaved, done: string) => {
    setStatus(saved.status)
    const text = `${done} ${appliedText(saved.ea)}`
    setOutcome({ ok: saved.ea.state !== 'refused', text })
    if (saved.ea.state === 'refused') {
      toast.error(text)
    } else {
      toast.success(done)
    }
    onApplied()
  }

  const test = async () =>
    run(async () => {
      const answer = await apiPost<EaProviderTest>(`${PATH}/test`, bodyOf(draft))
      setOutcome({ ok: answer.ok, text: answer.ok ? `Works: ${answer.message}` : answer.message })
    })

  const save = async () =>
    run(async () => {
      const saved = await apiPut<EaProviderSaved>(PATH, bodyOf(draft))
      if (saved.ea.state !== 'refused') {
        finish(saved, 'Provider saved.')
        return
      }
      const text = `Not saved. ${appliedText(saved.ea)}`
      setOutcome({ ok: false, text })
      toast.error(text)
    })

  const remove = async () => {
    const message = 'Seti deletes the saved provider and key, and the EA restarts on its host file.'
    const ok = await confirm({ message, detail: 'A live call ends.', confirmLabel: 'Remove', variant: 'destructive' })
    if (ok) {
      await run(async () => {
        finish(await apiRequest<EaProviderSaved>('DELETE', PATH), 'Provider removed.')
      })
    }
  }

  const keyMissing = needsKey(draft, stored)
  return (
    <SettingsCard title="Provider">
      <ProviderSource health={health} status={status} error={error} />
      <ProviderFields draft={draft} stored={stored} busy={busy || status === null} onChange={change} />
      <ProviderActions
        canSave={!busy && dirty && !keyMissing}
        canTest={!busy && !keyMissing}
        canRemove={stored === null ? null : !busy}
        onSave={() => void save()}
        onTest={() => void test()}
        onRemove={() => void remove()}
      />
      <OutcomeLine outcome={outcome} />
    </SettingsCard>
  )
}
