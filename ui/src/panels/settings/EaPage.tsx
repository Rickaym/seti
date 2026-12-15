import { EA_CLIENT_MESSAGES, callQualityText, type EaHealth } from '@seti/shared'
import { useCallback } from 'react'
import { SettingSwitch } from '@/components/SettingSwitch'
import { AddressSetting } from '@/components/ea/AddressSetting'
import {
  DeviceNotes,
  MicPicker,
  MicTest,
  ProcessingToggles,
  SpeakerPicker,
  TestSpeaker,
} from '@/components/ea/AudioDevices'
import { EaSwitchSetting } from '@/components/ea/EaSwitchSetting'
import { LanguageSetting } from '@/components/ea/LanguageSetting'
import { LiveContextCard } from '@/components/ea/LiveContextCard'
import { PromptCard } from '@/components/ea/PromptCard'
import { ProviderCard } from '@/components/ea/ProviderCard'
import { RelayCheck } from '@/components/ea/RelayCheck'
import { SearchCard } from '@/components/ea/SearchCard'
import { SetupCard } from '@/components/ea/SetupCard'
import { ToolsCard } from '@/components/ea/ToolsCard'
import { UsageCard } from '@/components/ea/UsageCard'
import { WakeSetting } from '@/components/ea/WakeSetting'
import { backgroundMicText } from '@/components/ea/away'
import { chainLines, useCallChain } from '@/components/ea/call-chain'
import { useEaCall, useEaCallStore } from '@/components/ea/call-context'
import { lastEndText } from '@/components/ea/call-end'
import { useCallHold } from '@/components/ea/call-hold'
import { pageNotices } from '@/components/ea/call-notice'
import type { Latency } from '@/components/ea/call-state'
import { CALL_SHORTCUT } from '@/components/ea/call-status'
import { setupNeed, useEaHealth } from '@/components/ea/useEaHealth'
import { useEaSettings } from '@/components/ea/useEaSettings'
import { cn } from '@/lib/utils'
import { CALM_FRAME } from '@/panels/settings/card-style'
import { SettingRow, SettingsBody, SettingsCard, SettingsHeader } from './layout'

function relayText(health: EaHealth | null): string {
  if (health === null) {
    return '-'
  }
  return health.turn ? 'TURN' : 'STUN only'
}

const API_NAMES = { chat: 'Chat Completions', responses: 'Responses' } as const

function modelText(health: EaHealth | null): string {
  const model = health?.model ?? '-'
  if (health?.llm_api === undefined || health.llm_host === undefined) {
    return model
  }
  return `${model}, ${API_NAMES[health.llm_api]} at ${health.llm_host}`
}

/** How long after a provider change the page asks the restarted EA where its provider comes from. */
const RESTART_CHECK_MS = 2000

const latencyText = (latency: Latency | null) =>
  latency === null ? '-' : `${String(Math.round(latency.last))} ms, avg ${String(Math.round(latency.average))} ms`

export function EaPage() {
  const store = useEaCallStore()
  const call = useEaCall()
  const callAudio = call.lastEnd?.quality ?? null
  const link = useCallChain()
  const chain = chainLines(link, useCallHold(link?.appHolds === true), pageNotices())
  const { state, refresh } = useEaHealth()
  const need = setupNeed(state)
  const health = state.status === 'up' ? state.health : null
  const settings = useEaSettings(
    useCallback(() => {
      store.notify(EA_CLIENT_MESSAGES.settingsChanged)
    }, [store]),
  )
  return (
    <SettingsBody
      narrow
      header={
        <SettingsHeader
          title="EA"
          description={`The assistant in the status bar and the EA chat. ${CALL_SHORTCUT.label} starts or ends a call.`}
        />
      }
    >
      <div className="space-y-4">
        {need !== null && (
          <div className={cn('border border-border [&>section]:border-b-0', CALM_FRAME)}>
            <SetupCard need={need} onCheck={refresh} />
          </div>
        )}
        <SettingsCard title="Audio">
          <SettingRow
            label="Microphone"
            stack
            description={
              <>
                What the EA hears. Kept per browser.
                <DeviceNotes kind="mic" />
              </>
            }
          >
            <MicPicker />
          </SettingRow>
          <SettingRow label="Mic level" stack description="The input level of the chosen microphone.">
            <MicTest />
          </SettingRow>
          <SettingRow
            label="Mic processing"
            stack
            description="Echo cancellation, noise suppression and auto gain. A live call switches at once."
          >
            <ProcessingToggles />
          </SettingRow>
          <SettingRow
            label="Speaker"
            stack
            description={
              <>
                Where the EA&apos;s voice plays.
                <DeviceNotes kind="speaker" />
              </>
            }
          >
            <SpeakerPicker />
            <TestSpeaker />
          </SettingRow>
          <SettingRow label="EA voice" description="Silences the EA until you turn it back on; it still hears you.">
            <SettingSwitch
              checked={call.outputMuted}
              onCheckedChange={store.setOutputMuted}
              label="Mute EA"
              hint="Mute the EA's voice in this browser"
            />
          </SettingRow>
        </SettingsCard>
        <SettingsCard title="Wake word">
          <p className="border-b border-border px-3 py-2 text-muted-foreground">
            With Wake word on, the EA only answers after its phrase and stays awake for the seconds after each exchange.
            Asleep, it listens for the phrase on its own host, so no audio goes to speech to text. Join on open connects
            the call asleep whenever Seti opens.
          </p>
          <WakeSetting className="flex-wrap border-t-0 py-3" state={settings} />
        </SettingsCard>
        <SettingsCard title="Manner">
          <SettingRow
            label="Address as"
            stack
            description="A title or name the EA uses now and then, such as sir, ma'am or your first name. Empty means none."
          >
            <AddressSetting state={settings} />
          </SettingRow>
          <SettingRow
            label="Language"
            stack
            description="What the EA listens, speaks and writes in; a change applies to a live call at once. The wake phrase stays in English words."
          >
            <LanguageSetting state={settings} />
          </SettingRow>
        </SettingsCard>
        <SettingsCard title="Inbox">
          <SettingRow
            label="Inbox relays"
            stack
            description="The EA may tell the agent an alert or message is about, in its own words, marked as not approved by you, and reports it in a line. Off, it asks you first."
          >
            <EaSwitchSetting
              state={settings}
              name="inbox_relays"
              label="Relays"
              hint="The EA may pass an inbox item to the agent it is about, in its own words, and tells you"
            />
          </SettingRow>
          <SettingRow
            label="Pass tasks on"
            stack
            description="The EA gives work from you, alerts and agents to the agent that fits, or starts one, and tells you in a line. Off, it asks you first. Security, access, merges, deploys, deletes, spending, messages to people and anything for you personally always wait for your yes."
          >
            <EaSwitchSetting
              state={settings}
              name="pass_tasks_on"
              label="Pass on"
              hint="The EA passes tasks to the fitting agent without asking first"
            />
          </SettingRow>
        </SettingsCard>
        <ProviderCard
          health={health}
          onApplied={() => {
            window.setTimeout(refresh, RESTART_CHECK_MS)
          }}
        />
        <SettingsCard title="Connection">
          <SettingRow
            label="Voice model"
            stack
            description="The language model behind the voice, and the API and host both models use."
          >
            <span data-testid="ea-voice-model" className="break-all">
              {modelText(health)}
            </span>
          </SettingRow>
          <SettingRow label="Chat model" description="The language model behind the typed chat, EA_TEXT_MODEL.">
            <span>{health?.text_model ?? health?.model ?? '-'}</span>
          </SettingRow>
          <SettingRow
            label="Call relay"
            description="TURN relays calls that cannot connect directly; STUN only cannot."
          >
            <span>{relayText(health)}</span>
          </SettingRow>
          <SettingRow label="Reply time" description="From you going quiet to the EA speaking, on the last call.">
            <span>{latencyText(call.signals.latency)}</span>
          </SettingRow>
          <SettingRow label="Last end" description="How the last call in this browser ended.">
            <span data-testid="ea-last-end">{lastEndText(call.lastEnd)}</span>
          </SettingRow>
          <SettingRow
            label="Background mic"
            description="Whether the last call still heard you after you left Seti, checked when you came back."
          >
            <span data-testid="ea-background-mic">{backgroundMicText(call.background)}</span>
          </SettingRow>
          {chain.length > 0 && (
            <SettingRow
              label="Mic chain"
              stack
              description="What kept the microphone in the background on the last call. The notification says Microphone on once the app holds it."
            >
              <ul data-testid="ea-mic-chain">
                {chain.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </SettingRow>
          )}
          {callAudio !== null && (
            <SettingRow label="Call audio" stack description="How the EA's voice reached you on the last call.">
              <span data-testid="ea-call-audio">{callQualityText(callAudio)}</span>
            </SettingRow>
          )}
          <SettingRow label="Relay test" stack description="Checks that this browser can reach the relay.">
            <RelayCheck />
          </SettingRow>
        </SettingsCard>
        <UsageCard />
        <SearchCard />
        <LiveContextCard />
        <ToolsCard />
        <PromptCard />
      </div>
    </SettingsBody>
  )
}
