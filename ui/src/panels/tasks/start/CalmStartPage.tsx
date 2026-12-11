import type { ContextPack } from '@seti/shared'
import { Import, Loader2, ShieldCheck, ShieldOff, UserRound, LayoutGrid } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { apiGet } from '@/api'
import { Hint } from '@/components/Hint'
import { OptionSelect } from '@/components/OptionSelect'
import { BackButton } from '@/components/SplitPane'
import { MessageFindBar } from '@/components/find/FindBar'
import { FindButton } from '@/components/find/FindButton'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useSystem } from '@/hooks/useSystem'
import { refreshTaskLists } from '@/hooks/useTasks'
import { useCurrentWorkspace } from '@/hooks/useWorkspaces'
import { withTokens } from '@/lib/attachments'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { AttachButton, DraftAttachments } from '@/panels/tasks/AttachmentChips'
import { CALM_FIELD, CalmMessageBox, CalmSend } from '@/panels/tasks/CalmMessageBox'
import { CommandField, ComposerStatus } from '@/panels/tasks/CommandField'
import { ModelPicker } from '@/panels/tasks/ModelPicker'
import { CALM_BUBBLE } from '@/panels/tasks/calm-classes'
import { ImportSessionsDialog } from '@/panels/tasks/import/ImportSessionsDialog'
import type { StartAgent } from '@/panels/tasks/start/useStartAgent'

const NO_ROLE = ''

/** The box's choices drawn as its quiet pills, not as framed selects. */
const PILLS = cn(
  '[&_[data-slot=select-trigger]]:h-7.5 [&_[data-slot=select-trigger]]:rounded-[9px] [&_[data-slot=select-trigger]]:border-0',
  '[&_[data-slot=select-trigger]]:bg-transparent [&_[data-slot=select-trigger]]:px-2.5 [&_[data-slot=select-trigger]]:text-[13px]',
  '[&_[data-slot=select-trigger]]:text-muted-foreground dark:[&_[data-slot=select-trigger]]:bg-transparent',
  '[&_[data-slot=select-trigger]:hover]:bg-accent dark:[&_[data-slot=select-trigger]:hover]:bg-accent',
  'pointer-coarse:[&_[data-slot=select-trigger]]:min-h-11',
)

/** A fact about the new agent under the box, or a toggle when the user may change it. */
const CHIP =
  'inline-flex h-7 items-center gap-1.5 rounded-full border border-border px-2.5 text-xs text-muted-foreground pointer-coarse:h-11 [&_svg]:size-3.5'

/** Role packs, the ones a start may name. */
function useRoles(): ContextPack[] {
  const [roles, setRoles] = useState<ContextPack[]>([])
  useEffect(() => {
    apiGet<ContextPack[]>('/context/packs').then(
      (packs) => {
        setRoles(packs.filter((pack) => pack.kind === 'role'))
      },
      () => {
        setRoles([])
      },
    )
  }, [])
  return roles
}

/** The role the new agent works under; hidden until the user has a role. */
function RolePick({
  role,
  onChange,
  disabled,
}: {
  role: string | null
  onChange: (role: string | null) => void
  disabled: boolean
}) {
  const roles = useRoles()
  if (roles.length === 0) {
    return null
  }
  const choices = [
    { value: NO_ROLE, label: 'No role' },
    ...roles.map((pack) => ({ value: pack.name, label: pack.name })),
  ]
  return (
    <Hint text="The standing brief it works under; a role's model applies unless you pick one" side="top">
      <span className="min-w-0">
        <OptionSelect
          label="Role"
          size="sm"
          icon={<UserRound aria-hidden className="size-3.5" />}
          value={role ?? NO_ROLE}
          choices={choices}
          disabled={disabled}
          onChange={(next) => {
            onChange(next === NO_ROLE ? null : next)
          }}
        />
      </span>
    </Hint>
  )
}

/** Sandboxed or not, as a chip the user turns off for this start; hidden while sandboxing is off. */
function SandboxChip({
  on,
  onChange,
  canChange,
  disabled,
}: {
  on: boolean
  onChange: (on: boolean) => void
  canChange: boolean
  disabled: boolean
}) {
  if (!(useSystem().data?.sandbox.enabled ?? true)) {
    return null
  }
  if (!canChange) {
    return (
      <span className={CHIP}>
        <ShieldCheck aria-hidden />
        Sandboxed
      </span>
    )
  }
  return (
    <Hint
      text={
        on
          ? 'Sandboxed: it sees only its folders and reaches only the listed hosts. Click to start it without.'
          : 'Unsandboxed: it runs on the host with your access. Click to sandbox it.'
      }
    >
      <button
        type="button"
        aria-label="Sandbox"
        aria-pressed={on}
        disabled={disabled}
        className={cn(CHIP, 'focus-ring hover:bg-accent hover:text-foreground disabled:opacity-50')}
        onClick={() => {
          onChange(!on)
        }}
      >
        {on ? <ShieldCheck aria-hidden /> : <ShieldOff aria-hidden />}
        {on ? 'Sandboxed' : 'Unsandboxed'}
      </button>
    </Hint>
  )
}

/** The workspace it joins, when there is more than one to join. */
function WorkspaceChip() {
  const { workspaces, current } = useCurrentWorkspace()
  if (workspaces.length < 2 || current === null) {
    return null
  }
  return (
    <span className={CHIP}>
      <LayoutGrid aria-hidden />
      Workspace {current.name}
    </span>
  )
}

/** While Seti sets the agent up: the message as it will open the chat, and a line on what runs. */
function SettingUp({ prompt, retrying, retryingLabel }: { prompt: string; retrying: boolean; retryingLabel: string }) {
  return (
    <div className="mx-auto flex w-full max-w-180 flex-col gap-4 px-8 pt-10 max-md:px-3 max-md:pt-4">
      {prompt.trim() !== '' && <div className={cn('calm:whitespace-pre-wrap', CALM_BUBBLE)}>{prompt}</div>}
      <p role="status" className="flex items-center gap-2.5 text-sm text-muted-foreground">
        <Loader2 aria-hidden className="size-3.5 animate-spin text-running" />
        {retrying ? retryingLabel : 'Setting up the agent: picking context and tools...'}
      </p>
      <div aria-hidden className="space-y-2 pt-1">
        <Skeleton className="h-3.5 w-11/12 rounded-md" />
        <Skeleton className="h-3.5 w-4/5 rounded-md" />
        <Skeleton className="h-3.5 w-3/5 rounded-md" />
      </div>
    </div>
  )
}

interface CalmStartProps {
  start: StartAgent
  greeting: string
  idle: string
  retryingLabel: string
}

/** The start page in the Calm layout: the chat's own message box under a greeting, facts as chips. */
export function CalmStartPage({ start, greeting, idle, retryingLabel }: CalmStartProps) {
  const box = useRef<HTMLDivElement>(null)
  const [importing, setImporting] = useState(false)
  const { attachments, find, starting, touch } = start
  const bar: ReactNode = (
    <>
      <AttachButton
        disabled={starting}
        onFiles={(chosen) => {
          start.setPrompt(withTokens(start.prompt, attachments.addFiles(chosen)))
        }}
      />
      <div className={cn('flex min-w-0 items-center gap-0.5 overflow-hidden [&>*]:min-w-0', PILLS)}>
        <RolePick role={start.role} onChange={start.setRole} disabled={starting} />
        <ModelPicker pick={start.pick} onChange={start.setPick} disabled={starting} />
      </div>
      <span className="flex-1" />
      {touch && <FindButton find={find} />}
      <CalmSend label="Start agent" disabled={!start.ready} onSend={() => void start.start()} />
    </>
  )
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-12 shrink-0 items-center gap-2 border-b border-border pr-3 pl-5 max-md:min-h-14 max-md:pl-3">
        <BackButton section="agents" label="agents" />
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold max-md:text-base">New agent</h1>
        <Hint text="Bring in Claude Code sessions from this machine as idle agents (Alt+I)">
          <Button
            variant="ghost"
            size="sm"
            className="rounded-lg text-muted-foreground pointer-coarse:h-11"
            onClick={() => {
              setImporting(true)
            }}
          >
            <Import />
            Import
          </Button>
        </Hint>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {starting ? (
          <SettingUp prompt={start.prompt} retrying={start.retrying} retryingLabel={retryingLabel} />
        ) : (
          <div className="pt-[12vh] max-md:pt-4">
            <CalmMessageBox
              box={box}
              above={
                <>
                  <h2 className="pb-4 font-heading text-[2rem]/tight max-md:pb-2 max-md:text-[1.625rem]/tight">
                    {greeting}
                  </h2>
                  <MessageFindBar find={find} editable />
                </>
              }
              attachments={<DraftAttachments attachments={attachments} />}
              field={
                <CommandField
                  value={start.prompt}
                  onChange={start.setPrompt}
                  commands={start.commands}
                  label="Message"
                  placeholder="What should the agent do?"
                  rows={3}
                  placement="below"
                  primary
                  onSubmit={() => void start.start()}
                  enterSends={!touch}
                  attach={{ text: attachments.addText, files: attachments.addFiles }}
                  find={find}
                  className={cn(CALM_FIELD, 'min-h-16')}
                />
              }
              bar={bar}
              below={
                <div className="flex flex-col gap-2 pt-2">
                  <div className="flex flex-wrap gap-1.5">
                    <SandboxChip
                      on={start.sandboxed}
                      onChange={start.setSandboxed}
                      canChange={start.canUnsandbox}
                      disabled={starting}
                    />
                    <WorkspaceChip />
                  </div>
                  <ComposerStatus
                    check={start.check}
                    commands={start.commands}
                    shellCwd={null}
                    idle={attachments.pending ?? idle}
                  />
                </div>
              }
              touch={touch}
            />
          </div>
        )}
      </div>
      {importing && (
        <ImportSessionsDialog
          onClose={() => {
            setImporting(false)
          }}
          onDone={(taskId) => {
            setImporting(false)
            refreshTaskLists()
            navigate('agents', taskId)
          }}
        />
      )}
    </div>
  )
}
