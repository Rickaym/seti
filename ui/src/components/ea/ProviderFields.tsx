import { EA_EFFORTS, type EaEffort, type EaModelApi, type EaProvider, type EaProviderKind } from '@seti/shared'
import { Cloud, Gauge, MessageSquare, Server, Workflow } from 'lucide-react'
import { TOUCH_OPTION } from '@/components/ModelSelect'
import { ToggleButton } from '@/components/ToggleButton'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SettingRow } from '@/panels/settings/layout'
import { needsKey, type ProviderDraft } from './provider-form'

const KINDS: { id: EaProviderKind; label: string; hint: string; icon: typeof Cloud }[] = [
  { id: 'openai', label: 'OpenAI', hint: "OpenAI's own API", icon: Cloud },
  { id: 'endpoint', label: 'Endpoint', hint: 'Another OpenAI-compatible endpoint at a base URL', icon: Server },
]

const APIS: { id: EaModelApi; label: string; hint: string; icon: typeof Cloud }[] = [
  { id: 'chat', label: 'Chat', hint: 'Chat Completions', icon: MessageSquare },
  { id: 'responses', label: 'Responses', hint: 'The Responses API', icon: Workflow },
]

const EFFORT_LABEL: Record<EaEffort, string> = {
  default: 'Model default',
  none: 'None',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
}

interface FieldsProps {
  draft: ProviderDraft
  stored: EaProvider | null
  busy: boolean
  onChange: (next: Partial<ProviderDraft>) => void
}

function keyDescription(draft: ProviderDraft, stored: EaProvider | null): string {
  if (stored?.key_set !== true) {
    return 'Not set. Seti seals it and never shows it again.'
  }
  return needsKey(draft, stored)
    ? 'Set for another host. Give the key for this one.'
    : 'Set. Seti never shows it; type a new one to replace it.'
}

/** The provider's fields: service, base URL, API, model, effort and the write-only key. */
export function ProviderFields({ draft, stored, busy, onChange }: FieldsProps) {
  return (
    <>
      <SettingRow label="Service" stack description="OpenAI, or another OpenAI-compatible endpoint.">
        <div role="group" aria-label="Service" className="flex flex-wrap items-center gap-1.5">
          {KINDS.map((kind) => (
            <ToggleButton
              key={kind.id}
              pressed={draft.kind === kind.id}
              onPressedChange={() => {
                onChange({ kind: kind.id })
              }}
              icon={kind.icon}
              label={kind.label}
              hint={kind.hint}
              disabled={busy}
            />
          ))}
        </div>
      </SettingRow>
      {draft.kind === 'endpoint' && (
        <SettingRow label="Base URL" stack description="The endpoint's OpenAI-compatible base URL, over https.">
          <Input
            aria-label="Base URL"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            className="w-72 max-md:w-full"
            placeholder="https://llm.example.com/v1"
            value={draft.baseUrl}
            disabled={busy}
            onChange={(event) => {
              onChange({ baseUrl: event.target.value })
            }}
          />
        </SettingRow>
      )}
      <SettingRow label="API" stack description="How the EA calls the model.">
        <div role="group" aria-label="API" className="flex flex-wrap items-center gap-1.5">
          {APIS.map((api) => (
            <ToggleButton
              key={api.id}
              pressed={draft.api === api.id}
              onPressedChange={() => {
                onChange({ api: api.id })
              }}
              icon={api.icon}
              label={api.label}
              hint={api.hint}
              disabled={busy}
            />
          ))}
        </div>
      </SettingRow>
      <SettingRow
        label="Model"
        stack
        description="The model, or the deployment name your endpoint gives it. Voice, chat and think all use it."
      >
        <Input
          aria-label="Model"
          autoComplete="off"
          spellCheck={false}
          className="w-72 max-md:w-full"
          placeholder="Model or deployment"
          value={draft.model}
          disabled={busy}
          onChange={(event) => {
            onChange({ model: event.target.value })
          }}
        />
      </SettingRow>
      <SettingRow label="Effort" stack description="How hard the model reasons. Model default sends none.">
        <Select
          value={draft.effort}
          disabled={busy}
          onValueChange={(value) => {
            onChange({ effort: EA_EFFORTS.find((effort) => effort === value) ?? 'default' })
          }}
        >
          <SelectTrigger aria-label="Effort">
            <Gauge aria-hidden className="size-3.5 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            {EA_EFFORTS.map((effort) => (
              <SelectItem key={effort} value={effort} className={TOUCH_OPTION}>
                {EFFORT_LABEL[effort]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingRow>
      <SettingRow label="Key" stack description={keyDescription(draft, stored)}>
        <Input
          aria-label="Key"
          type="password"
          autoComplete="off"
          className="w-72 font-mono max-md:w-full"
          placeholder={stored?.key_set === true ? 'Replace' : 'Paste'}
          value={draft.key}
          disabled={busy}
          onChange={(event) => {
            onChange({ key: event.target.value })
          }}
        />
      </SettingRow>
    </>
  )
}
