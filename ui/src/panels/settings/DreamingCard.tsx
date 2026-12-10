import { DREAM_MODELS, type DreamModel, type DreamNight, type DreamSettings } from '@seti/shared'
import { Save } from 'lucide-react'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { apiGet, apiPut, errorText } from '@/api'
import { CardNote } from '@/components/CardNote'
import { ModelSelect } from '@/components/ModelSelect'
import { OptionSelect } from '@/components/OptionSelect'
import { SettingSwitch } from '@/components/SettingSwitch'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useLeaveGuard } from '@/hooks/useLeaveGuard'
import { toast } from '@/lib/toast'
import { SettingRow, SettingsCard } from './layout'

const TITLE = 'Dreaming'

const MODEL_NAMES: Record<DreamModel, string> = {
  sonnet: 'Sonnet',
  haiku: 'Haiku',
  agent: "Agent's model",
  'claude-sonnet-5-5': 'Sonnet 5.5',
  'claude-haiku-5-5': 'Haiku 5.5',
}

/** The offered models, and a pinned one a setting saved by an earlier release still names. */
const modelChoices = (current: DreamModel): DreamModel[] =>
  DREAM_MODELS.some((model) => model === current) ? [...DREAM_MODELS] : [...DREAM_MODELS, current]

type Form = Pick<DreamSettings, 'window_start' | 'window_end' | 'model' | 'at_once'> & {
  zone: string
  dream_budget_usd: string
  night_budget_usd: string
}

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

const toForm = (settings: DreamSettings): Form => ({
  window_start: settings.window_start,
  window_end: settings.window_end,
  zone: settings.zone ?? browserZone(),
  model: settings.model,
  at_once: settings.at_once,
  dream_budget_usd: settings.dream_budget_usd.toFixed(2),
  night_budget_usd: settings.night_budget_usd.toFixed(2),
})

const formBody = (form: Form) => ({
  ...form,
  dream_budget_usd: Number(form.dream_budget_usd),
  night_budget_usd: Number(form.night_budget_usd),
})

const ZONES = (() => {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    return []
  }
})()

/** How last night went, in one line. */
function lastNightLine(night: DreamNight | null): string {
  if (night === null) {
    return 'No night yet'
  }
  if (night.state === 'missed') {
    return `${night.night}: Seti was down for the whole window`
  }
  const dreamt = night.runs.filter((run) => run.state === 'done' || run.state === 'stopped').length
  const skipped =
    night.runs.filter((run) => run.state === 'skipped').length + Object.values(night.skipped).reduce((a, b) => a + b, 0)
  return `${night.night}: ${String(dreamt)} dreamt, ${String(skipped)} skipped, $${night.cost_usd.toFixed(2)}`
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <SettingRow label={label} stack>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </SettingRow>
  )
}

function DreamingForm({ initial, night }: { initial: DreamSettings; night: DreamNight | null }) {
  const zoneList = useId()
  const [saved, setSaved] = useState(initial)
  const [form, setForm] = useState(() => toForm(initial))
  const [busy, setBusy] = useState(false)
  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(saved))
  useLeaveGuard(dirty)
  const set = (patch: Partial<Form>) => {
    setForm((current) => ({ ...current, ...patch }))
  }

  const put = async (body: object) => {
    setBusy(true)
    try {
      const next = await apiPut<DreamSettings>('/dreams/settings', body)
      setSaved(next)
      setForm(toForm(next))
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsCard
      title={TITLE}
      actions={
        <Button size="sm" onClick={() => void put(formBody(form))} disabled={!dirty || busy}>
          <Save />
          Save
        </Button>
      }
    >
      <SettingRow
        label="Nightly"
        description="Lets agents tidy their memory at night in a sandbox, one at a time: those active since their last dream, or every agent while Workspace is on."
      >
        <SettingSwitch
          checked={saved.enabled}
          disabled={busy || dirty}
          onCheckedChange={(enabled) => void put(enabled ? { enabled, zone: form.zone } : { enabled })}
          label="Dreaming"
          hint={saved.enabled ? 'Turn nightly dreams off' : 'Turn nightly dreams on in the window below'}
        />
      </SettingRow>
      <SettingRow
        label="Workspace"
        description="Each dream also tidies its agent's folders: rebuildable folders and merged clones unused 7 days are removed, other files unused 14 days go to the trash for 14 days."
      >
        <SettingSwitch
          checked={saved.cleanups}
          disabled={busy || dirty}
          onCheckedChange={(cleanups) => void put({ cleanups })}
          label="Tidy"
          hint={saved.cleanups ? "Dreams leave agents' folders as they are" : "Let dreams tidy agents' folders"}
        />
      </SettingRow>
      <Field label="Window">
        <Input
          aria-label="Window start"
          type="time"
          value={form.window_start}
          onChange={(e) => {
            set({ window_start: e.target.value })
          }}
          className="w-28 dark:scheme-dark"
        />
        <span className="text-muted-foreground">to</span>
        <Input
          aria-label="Window end"
          type="time"
          value={form.window_end}
          onChange={(e) => {
            set({ window_end: e.target.value })
          }}
          className="w-28 dark:scheme-dark"
        />
      </Field>
      <Field label="Zone">
        <Input
          aria-label="Zone"
          list={zoneList}
          value={form.zone}
          onChange={(e) => {
            set({ zone: e.target.value })
          }}
          className="w-56"
        />
        <datalist id={zoneList}>
          {ZONES.map((zone) => (
            <option key={zone} value={zone} />
          ))}
        </datalist>
      </Field>
      <Field label="Model">
        <ModelSelect
          label="Model"
          hint="The model a dream runs on"
          value={form.model}
          lead={modelChoices(form.model).map((model) => ({ value: model, label: MODEL_NAMES[model] }))}
          size="default"
          onChange={(value) => {
            set({ model: modelChoices(form.model).find((model) => model === value) ?? form.model })
          }}
        />
      </Field>
      <Field label="Budget">
        <Input
          aria-label="Per dream"
          type="number"
          inputMode="decimal"
          step="0.1"
          value={form.dream_budget_usd}
          onChange={(e) => {
            set({ dream_budget_usd: e.target.value })
          }}
          className="w-20"
        />
        <span className="text-muted-foreground">a dream,</span>
        <Input
          aria-label="Per night"
          type="number"
          inputMode="decimal"
          step="0.5"
          value={form.night_budget_usd}
          onChange={(e) => {
            set({ night_budget_usd: e.target.value })
          }}
          className="w-20"
        />
        <span className="text-muted-foreground">a night, in dollars</span>
      </Field>
      <Field label="At once">
        <OptionSelect
          label="At once"
          value={String(form.at_once)}
          choices={[1, 2, 3].map((count) => ({ value: String(count), label: String(count) }))}
          onChange={(value) => {
            set({ at_once: Number(value) })
          }}
        />
      </Field>
      <SettingRow label="Last night" description={lastNightLine(night)}>
        {null}
      </SettingRow>
    </SettingsCard>
  )
}

/** Nightly Dreaming: off until the user turns it on, its window, zone, model and caps. */
export function DreamingCard() {
  const [state, setState] = useState<{ settings: DreamSettings; night: DreamNight | null } | null>(null)
  useEffect(() => {
    Promise.all([apiGet<DreamSettings>('/dreams/settings'), apiGet<DreamNight | null>('/dreams')]).then(
      ([settings, night]) => {
        setState({ settings, night })
      },
      (e: unknown) => toast.error(errorText(e)),
    )
  }, [])
  if (state === null) {
    return (
      <SettingsCard title={TITLE}>
        <CardNote>Loading...</CardNote>
      </SettingsCard>
    )
  }
  return <DreamingForm initial={state.settings} night={state.night} />
}
