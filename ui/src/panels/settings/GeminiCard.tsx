import { GEMINI_MODELS, type GeminiSettingsInput, type GeminiStatus } from '@seti/shared'
import { useState } from 'react'
import { apiPost, apiPut, errorText } from '@/api'
import { CardNote } from '@/components/CardNote'
import { ModelSelect } from '@/components/ModelSelect'
import { RuntimeIcon } from '@/components/RuntimeIcon'
import { SettingSwitch } from '@/components/SettingSwitch'
import { useInstallPoll } from '@/hooks/useInstallPoll'
import { useOfferedModels } from '@/hooks/useModelProof'
import { refreshRuntimes, useRuntimes } from '@/hooks/useRuntimes'
import { toast } from '@/lib/toast'
import { ProofNote } from './ProofNote'
import { InstallRow, KeyRow, StateWord, type RuntimeWords } from './RuntimeParts'
import { SettingRow, SettingsCard } from './layout'

const WORDS: RuntimeWords = { name: 'Gemini', program: 'Gemini CLI', key: 'Gemini API' }

const DEFAULT = 'default'
const MARK = <RuntimeIcon runtime="gemini" className="size-4" />

interface RowProps {
  status: GeminiStatus
  busy: boolean
  put: (body: GeminiSettingsInput) => Promise<void>
}

function DefaultModelRow({ status, busy, put }: RowProps) {
  const offered = useOfferedModels('gemini')
  return (
    <SettingRow
      label="Default model"
      stack
      description={`The model a new Gemini agent starts with unless it picks its own. Cost is an estimate from Google's prices as of ${status.pricesAsOf}.`}
    >
      <ModelSelect
        label="Default model"
        hint="The model a new Gemini agent starts with"
        icon={<RuntimeIcon runtime="gemini" className="size-3.5" />}
        value={status.settings.default_model ?? DEFAULT}
        lead={[{ value: DEFAULT, label: 'Default model' }, ...offered.map((id) => ({ value: id, label: id }))]}
        disabled={busy}
        size="default"
        onChange={(value) => void put({ default_model: GEMINI_MODELS.find((id) => id === value) ?? null })}
      />
    </SettingRow>
  )
}

function GeminiForm({ status }: { status: GeminiStatus }) {
  const [busy, setBusy] = useState(false)
  const { enabled, evaluator_decides: rulesDecide } = status.settings
  useInstallPoll(status.state === 'installing')
  const send = async (call: () => Promise<GeminiStatus>) => {
    setBusy(true)
    try {
      await call()
      refreshRuntimes()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const put = async (body: GeminiSettingsInput) => send(async () => apiPut<GeminiStatus>('/runtimes/gemini', body))
  const retry = async () => send(async () => apiPost<GeminiStatus>('/runtimes/gemini/retry'))
  return (
    <SettingsCard title="Gemini" icon={MARK} actions={<StateWord status={status} words={WORDS} />}>
      <SettingRow
        label="Gemini agents"
        description="Lets new agents run on Google's Gemini models through Gemini CLI, always sandboxed."
      >
        <SettingSwitch
          checked={enabled}
          disabled={busy}
          onCheckedChange={(on) => void put({ enabled: on })}
          label="Gemini"
          hint={
            enabled
              ? 'Turn Gemini off: no new Gemini agents, and Seti removes its copy'
              : `Turn Gemini on: Seti installs Gemini CLI ${status.pinned} for new agents`
          }
        />
      </SettingRow>
      <ProofNote runtime="gemini" />
      <InstallRow status={status} words={WORDS} busy={busy} retry={retry} />
      {enabled && <KeyRow status={status} words={WORDS} />}
      <SettingRow
        label="Rules decide"
        description="On by default: Seti's judge answers each Gemini call your rules leave, so most run and the rest ask you; Seti's guards and safety checks and your deny, ask or review rules still stop calls first. Off: every call asks."
      >
        <SettingSwitch
          checked={rulesDecide}
          disabled={busy}
          onCheckedChange={(on) => void put({ evaluator_decides: on })}
          label="Rules"
          hint={rulesDecide ? 'Ask me about every Gemini call again' : "Let rules and Seti's judge answer Gemini calls"}
        />
      </SettingRow>
      <SettingRow
        label="Unasked"
        stack
        description="Gemini CLI runs a few read-only commands, such as cat, ls and grep, without asking. The sandbox is what limits them."
      >
        {null}
      </SettingRow>
      <DefaultModelRow status={status} busy={busy} put={put} />
    </SettingsCard>
  )
}

/** Gemini: off by default; on, Seti installs Gemini CLI, and the card shows its key and defaults. */
export function GeminiCard() {
  const { data, error } = useRuntimes()
  if (data === undefined) {
    return (
      <SettingsCard title="Gemini" icon={MARK}>
        <CardNote>{error ?? 'Loading...'}</CardNote>
      </SettingsCard>
    )
  }
  return <GeminiForm status={data.gemini} />
}
