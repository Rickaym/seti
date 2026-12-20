import { type CodexSettingsInput, type CodexStatus } from '@seti/shared'
import { useState } from 'react'
import { apiPost, apiPut, errorText } from '@/api'
import { CardNote } from '@/components/CardNote'
import { RuntimeIcon } from '@/components/RuntimeIcon'
import { SettingSwitch } from '@/components/SettingSwitch'
import { useInstallPoll } from '@/hooks/useInstallPoll'
import { refreshRuntimes, useRuntimes } from '@/hooks/useRuntimes'
import { toast } from '@/lib/toast'
import { CodexAccount } from './CodexAccount'
import { CodexAdvanced, type CodexRowProps } from './CodexAdvanced'
import { CodexProgramFix } from './CodexProgramFix'
import { ProofNote } from './ProofNote'
import { InstallRow, KeyRow, StateWord, type RuntimeWords } from './RuntimeParts'
import { SettingRow, SettingsCard } from './layout'

const WORDS: RuntimeWords = { name: 'Codex', program: 'Codex', key: 'OpenAI' }
const MARK = <RuntimeIcon runtime="codex" className="size-4" />

/** Whether Codex failed because the program the user named is missing or another version. */
const ownProgramFailed = (status: CodexStatus): boolean =>
  status.state === 'failed' && status.failure?.reason === 'program' && status.settings.program !== null

function CodexForm({ status }: { status: CodexStatus }) {
  const [busy, setBusy] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const [focusProgram, setFocusProgram] = useState(false)
  const { enabled, evaluator_decides: rulesDecide } = status.settings
  useInstallPoll(status.state === 'installing' || status.account === 'pending')
  const send = async (call: () => Promise<CodexStatus>) => {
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
  const put = async (body: CodexSettingsInput) => send(async () => apiPut<CodexStatus>('/runtimes/codex', body))
  const retry = async () => send(async () => apiPost<CodexStatus>('/runtimes/codex/retry'))
  const rows: CodexRowProps = { status, busy, put }
  return (
    <SettingsCard title="Codex" icon={MARK} actions={<StateWord status={status} words={WORDS} />}>
      <SettingRow
        label="Codex agents"
        description="Lets new agents run on OpenAI's models through Codex, always sandboxed."
      >
        <SettingSwitch
          checked={enabled}
          disabled={busy}
          onCheckedChange={(on) => void put({ enabled: on })}
          label="Codex"
          hint={
            enabled
              ? 'Turn Codex off: no new Codex agents, and Seti removes its copy'
              : `Turn Codex on: Seti installs Codex ${status.pinned} for new agents`
          }
        />
      </SettingRow>
      <ProofNote runtime="codex" />
      {ownProgramFailed(status) ? (
        <CodexProgramFix
          {...rows}
          retry={retry}
          changePath={() => {
            setFocusProgram(true)
            setAdvanced(true)
          }}
        />
      ) : (
        <InstallRow status={status} words={WORDS} busy={busy} retry={retry} />
      )}
      {(enabled || (status.logins?.length ?? 0) > 0 || status.account === 'pending') && (
        <CodexAccount status={status} />
      )}
      {enabled && (status.account !== 'connected' || status.settings.program !== null) && (
        <KeyRow status={status} words={WORDS} />
      )}
      <SettingRow
        label="Rules decide"
        description="On by default: a Codex agent's calls run unless Seti's guards and safety checks or your deny, ask or review rules stop them. Off: every call asks."
      >
        <SettingSwitch
          checked={rulesDecide}
          disabled={busy}
          onCheckedChange={(on) => void put({ evaluator_decides: on })}
          label="Rules"
          hint={
            rulesDecide
              ? 'Ask me about every Codex call again'
              : 'Let rules decide for all Codex agents, including pending calls'
          }
        />
      </SettingRow>
      <CodexAdvanced
        {...rows}
        open={advanced}
        onOpenChange={(open) => {
          setAdvanced(open)
          setFocusProgram(false)
        }}
        focusProgram={focusProgram}
      />
    </SettingsCard>
  )
}

/** Codex: off by default; on, Seti installs it, and the card shows its key and who answers calls. */
export function CodexCard() {
  const { data, error } = useRuntimes()
  if (data === undefined) {
    return (
      <SettingsCard title="Codex" icon={MARK}>
        <CardNote>{error ?? 'Loading...'}</CardNote>
      </SettingsCard>
    )
  }
  return <CodexForm status={data.codex} />
}
