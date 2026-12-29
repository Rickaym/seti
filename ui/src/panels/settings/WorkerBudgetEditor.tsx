import { workerBudgetInput, type WorkerBudget } from '@seti/shared'
import { Pencil, RotateCcw, Save } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiGet, apiPut, errorText } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/lib/toast'
import { SettingRow, SettingsCard } from './layout'

const usd = (value: number) => `$${value.toFixed(2)}`

export function WorkerBudgetEditor({ taskId }: { taskId?: string }) {
  const path = taskId === undefined ? '/resources/worker-budget' : `/tasks/${taskId}/worker-budget`
  const [saved, setSaved] = useState<WorkerBudget | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    apiGet<WorkerBudget>(path).then(
      (value) => {
        if (active) {
          setSaved(value)
        }
      },
      (e: unknown) => {
        if (active) {
          setError(errorText(e))
        }
      },
    )
    return () => {
      active = false
    }
  }, [path])
  if (saved === null) {
    return error === '' ? <span>Loading...</span> : <span role="alert">{error}</span>
  }
  const save = async (cap: number | null) => {
    setBusy(true)
    try {
      setSaved(await apiPut<WorkerBudget>(path, { cap }))
      setDraft(null)
      toast.success('Worker budget saved. Applies to new starts immediately.')
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const parsed = workerBudgetInput.safeParse({ cap: Number(draft) })
  const spent = saved.spent_usd
  const blocked = spent !== null && spent >= saved.effective
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {draft === null ? (
          <>
            <span>
              {spent === null ? '' : `${usd(spent)} of `}
              {usd(saved.effective)} / 24 h {taskId !== undefined && (saved.override === null ? '(default)' : '(own)')}
            </span>
            <Button
              aria-label="Change worker budget"
              variant="ghost"
              size="sm"
              className="h-6 px-1.5"
              onClick={() => {
                setDraft(String(saved.effective))
              }}
            >
              <Pencil />
              Edit
            </Button>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2">
              USD
              <Input
                className="w-28"
                aria-label="Worker budget in USD"
                type="number"
                step="0.01"
                min="0.01"
                inputMode="decimal"
                value={draft}
                aria-invalid={!parsed.success}
                disabled={busy}
                onChange={(event) => {
                  setDraft(event.target.value)
                }}
              />
            </div>
            <Button
              size="sm"
              disabled={busy || !parsed.success}
              onClick={() => parsed.success && void save(parsed.data.cap)}
            >
              <Save />
              Save
            </Button>
            {saved.override !== null && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void save(null)}>
                <RotateCcw />
                Default ({usd(saved.default_usd)})
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setDraft(null)
              }}
            >
              Cancel
            </Button>
          </>
        )}
      </div>
      {draft !== null && !parsed.success && (
        <p role="alert" className="text-destructive">
          Enter a positive dollar amount with up to two decimal places.
        </p>
      )}
      {blocked && (
        <p role="status" className="text-destructive">
          Budget reached. New worker starts are paused.
        </p>
      )}
      <p className="text-meta text-muted-foreground">
        Counts the last 24 hours of worker costs. Existing workers can keep spending.
      </p>
    </div>
  )
}

export function WorkerBudgetCard() {
  return (
    <SettingsCard title="Worker budget">
      <SettingRow
        stack
        label="Default per agent"
        description="Set a different budget for an individual agent in its Session settings."
      >
        <WorkerBudgetEditor />
      </SettingRow>
    </SettingsCard>
  )
}
