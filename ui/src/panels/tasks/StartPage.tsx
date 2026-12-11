import { ArrowUp, Loader2, ShieldCheck, ShieldOff } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { BackButton } from '@/components/SplitPane'
import { MessageFindBar } from '@/components/find/FindBar'
import { FindButton } from '@/components/find/FindButton'
import { useCalmLayout } from '@/components/theme/layout'
import { Button } from '@/components/ui/button'
import { RETRYING_LABEL } from '@/hooks/useClientSend'
import { useSystem } from '@/hooks/useSystem'
import { useUserName } from '@/hooks/useUserName'
import { withTokens } from '@/lib/attachments'
import { AttachButton, DraftAttachments } from '@/panels/tasks/AttachmentChips'
import { CommandField, ComposerStatus } from '@/panels/tasks/CommandField'
import { ModelPicker } from '@/panels/tasks/ModelPicker'
import { CalmStartPage } from '@/panels/tasks/start/CalmStartPage'
import { useStartAgent, type StartAgent } from '@/panels/tasks/start/useStartAgent'

const HINT = 'Enter starts it, Ctrl+Enter adds a line. It works in its own folder and clones what it needs.'
const TOUCH_HINT = 'It works in its own folder and clones what it needs.'
const UNSANDBOXED = 'Starts outside the sandbox, with your access to every file, host and credential.'

/** What the composer says while idle: a start on Codex or unsandboxed says so first. */
function idleHint(sandboxed: boolean, touch: boolean, runtimeHint: string | null): string {
  if (runtimeHint !== null) {
    return runtimeHint
  }
  if (!sandboxed) {
    return UNSANDBOXED
  }
  return touch ? TOUCH_HINT : HINT
}

interface SandboxToggleProps {
  on: boolean
  onChange: (on: boolean) => void
  disabled: boolean
}

/** The new agent's sandbox: on unless the user turns it off; hidden while off in settings. */
function SandboxToggle({ on, onChange, disabled }: SandboxToggleProps) {
  if (!(useSystem().data?.sandbox.enabled ?? true)) {
    return null
  }
  return (
    <Hint
      text={
        on
          ? 'Sandboxed: it sees only its folders and reaches only the listed hosts. Click to start it without.'
          : 'Unsandboxed: it runs on the host with your access. Click to sandbox it.'
      }
    >
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Sandbox"
        aria-pressed={on}
        disabled={disabled}
        className="shrink-0 aria-pressed:text-primary pointer-coarse:size-10"
        onClick={() => {
          onChange(!on)
        }}
      >
        {on ? <ShieldCheck /> : <ShieldOff />}
      </Button>
    </Hint>
  )
}

/** Older installs stored "there" when git had no name, so it greets nobody in particular. */
function greeting(name: string | null): string {
  const named = name?.trim() ?? ''
  return named === '' || named.toLowerCase() === 'there' ? 'Your move' : `Your move, ${named}`
}

function ClassicStartPage({ start, name }: { start: StartAgent; name: string | null }) {
  const { touch, prompt, setPrompt, attachments, find, starting, sandboxed, setSandboxed } = start
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 px-3 pt-2 md:hidden">
        <BackButton section="agents" label="agents" />
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-4">
        <h1 className="text-center text-2xl font-medium tracking-tight max-md:text-xl">{greeting(name)}</h1>
      </div>
      <div className="shrink-0 px-4 pb-4 max-md:px-2 max-md:pb-2">
        <div data-composer className="mx-auto w-full max-w-2xl space-y-2">
          <div className="relative border border-border bg-card focus-within:border-ring">
            {start.files > 0 && (
              <div className="px-2 pt-2">
                <DraftAttachments attachments={attachments} />
              </div>
            )}
            <MessageFindBar find={find} editable={!starting} />
            <CommandField
              value={prompt}
              onChange={setPrompt}
              commands={start.commands}
              label="Message"
              placeholder="What should the agent do?"
              rows={3}
              disabled={starting}
              placement="above"
              primary
              onSubmit={() => void start.start()}
              enterSends={!touch}
              attach={{ text: attachments.addText, files: attachments.addFiles }}
              find={find}
              className="min-h-20 border-0 px-3 py-3 text-sm focus-visible:ring-0 md:text-sm dark:bg-transparent"
            />
            <div className="flex items-end gap-1 px-2 pb-2">
              <ModelPicker pick={start.pick} onChange={start.setPick} disabled={starting} />
              <div className="ml-auto flex shrink-0 items-center gap-1">
                {start.canUnsandbox && <SandboxToggle on={sandboxed} onChange={setSandboxed} disabled={starting} />}
                {touch && <FindButton find={find} />}
                <AttachButton
                  disabled={starting}
                  onFiles={(chosen) => {
                    setPrompt(withTokens(prompt, attachments.addFiles(chosen)))
                  }}
                />
                <Hint text={touch ? 'Start the agent' : 'Start the agent (Enter)'}>
                  <Button
                    size="icon-sm"
                    className="shrink-0 pointer-coarse:size-10"
                    aria-label="Start agent"
                    disabled={!start.ready}
                    onClick={() => void start.start()}
                  >
                    {starting ? <Loader2 className="animate-spin" /> : <ArrowUp />}
                  </Button>
                </Hint>
              </div>
            </div>
          </div>
          {starting ? (
            <p role="status" className="px-1 text-2xs text-muted-foreground">
              {start.retrying ? RETRYING_LABEL : 'Setting up the agent: picking context and tools...'}
            </p>
          ) : (
            <ComposerStatus
              check={start.check}
              commands={start.commands}
              shellCwd={null}
              idle={attachments.pending ?? idleHint(sandboxed, touch, start.runtimeHint)}
            />
          )}
        </div>
      </div>
    </div>
  )
}

/** The start of every agent: one message, and Seti sets the rest up. */
export function StartPage({ routeId = null }: { routeId?: string | null }) {
  const name = useUserName()
  const start = useStartAgent()
  const [calm] = useCalmLayout()
  if (calm) {
    return (
      <CalmStartPage
        start={start}
        greeting={`${greeting(name)}.`}
        idle={idleHint(start.sandboxed, start.touch, start.runtimeHint)}
        retryingLabel={RETRYING_LABEL}
        routeId={routeId}
      />
    )
  }
  return <ClassicStartPage start={start} name={name} />
}
