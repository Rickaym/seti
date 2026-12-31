import { CODEX_EFFORTS, CODEX_MODELS, modelLabel, type CodexSettingsInput, type CodexStatus } from '@seti/shared'
import { ChevronRight, Gauge, Save } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ModelSelect, TOUCH_OPTION } from '@/components/ModelSelect'
import { RuntimeIcon } from '@/components/RuntimeIcon'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useLeaveGuard } from '@/hooks/useLeaveGuard'
import { useOfferedModels } from '@/hooks/useModelProof'
import { CHEVRON_TURN } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { SettingRow } from './layout'

export interface CodexRowProps {
  status: CodexStatus
  busy: boolean
  put: (body: CodexSettingsInput) => Promise<void>
}

const DEFAULT = 'default'

/** The listed value the select chose, or null for the default. */
const pick = <T extends string>(list: readonly T[], value: string): T | null =>
  list.find((item) => item === value) ?? null

/** A codex program of the user's in place of Seti's copy, for a machine without network access. */
function OwnProgramRow({ status, busy, put, focus }: CodexRowProps & { focus: boolean }) {
  const [program, setProgram] = useState(status.settings.program ?? '')
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (focus) {
      field.current?.focus()
    }
  }, [focus])
  const dirty = program.trim() !== (status.settings.program ?? '')
  useLeaveGuard(dirty)
  return (
    <SettingRow
      label="Own program"
      stack
      description={`Only for a machine without network access: the absolute path of a codex program, version ${status.pinned}. Empty, Seti installs its own copy.`}
    >
      <div className="flex items-center gap-2">
        <Input
          aria-label="Own program"
          ref={field}
          value={program}
          placeholder="/path/to/codex"
          className="w-64 font-mono max-md:w-full"
          onChange={(e) => {
            setProgram(e.target.value)
          }}
        />
        <Button
          size="sm"
          disabled={!dirty || busy}
          onClick={() => void put({ program: program.trim() === '' ? null : program.trim() })}
        >
          <Save />
          Save
        </Button>
      </div>
    </SettingRow>
  )
}

function DefaultsRow({ status, busy, put }: CodexRowProps) {
  const { default_model: model, default_effort: effort } = status.settings
  const offered = useOfferedModels('codex')
  return (
    <SettingRow
      label="Defaults"
      stack
      description={`The model and effort a new Codex agent starts with unless it picks its own. Cost is an estimate from prices as of ${status.pricesAsOf}.`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <ModelSelect
          label="Default model"
          hint="The model a new Codex agent starts with"
          icon={<RuntimeIcon runtime="codex" className="size-3.5" />}
          value={model ?? DEFAULT}
          lead={[
            { value: DEFAULT, label: 'Default model' },
            ...offered.map((id) => ({ value: id, label: modelLabel(id) })),
          ]}
          disabled={busy}
          size="default"
          onChange={(value) => void put({ default_model: pick(CODEX_MODELS, value) })}
        />
        <Select
          value={effort ?? DEFAULT}
          disabled={busy}
          onValueChange={(value) => void put({ default_effort: pick(CODEX_EFFORTS, value) })}
        >
          <SelectTrigger aria-label="Default effort">
            <Gauge aria-hidden className="size-3.5 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            <SelectItem value={DEFAULT} className={TOUCH_OPTION}>
              Default effort
            </SelectItem>
            {CODEX_EFFORTS.map((id) => (
              <SelectItem key={id} value={id} className={TOUCH_OPTION}>
                {id}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </SettingRow>
  )
}

interface AdvancedProps extends CodexRowProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Puts the focus on Own program as it opens, after the user asked to change the path. */
  focusProgram: boolean
}

/** What few setups need, folded away: a program of the user's and the defaults of new agents. */
export function CodexAdvanced({ open, onOpenChange, focusProgram, ...props }: AdvancedProps) {
  const own = props.status.settings.program !== null
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="group/advanced border-b border-border">
      <CollapsibleTrigger className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted">
        <ChevronRight
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground group-data-[state=open]/advanced:rotate-90',
            CHEVRON_TURN,
          )}
        />
        <span className="font-medium">Advanced</span>
        <span className="min-w-0 flex-1 truncate text-right text-muted-foreground">
          {own ? 'Own program' : 'Seti installs Codex'}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t border-border">
        <OwnProgramRow key={props.status.settings.program ?? ''} {...props} focus={focusProgram} />
        <DefaultsRow {...props} />
      </CollapsibleContent>
    </Collapsible>
  )
}
