import type { Task } from '@seti/shared'
import { Activity, KeyRound, Settings, SlidersHorizontal, Users, X, type LucideIcon } from 'lucide-react'
import { memo, useState, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { useCalmLayout } from '@/components/theme/layout'
import { Button } from '@/components/ui/button'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useCapabilities } from '@/hooks/useCapabilities'
import { useNarrow } from '@/hooks/useMedia'
import { useSandboxed } from '@/hooks/useSandboxed'
import { useScrollEdges } from '@/hooks/useScrollEdges'
import { WIDE_BUTTON, WIDE_LABEL } from '@/lib/wide-label'
import { TaskAccessDialog } from '@/panels/access/TaskAccess'
import { ContinueOn } from '@/panels/tasks/ContinueOn'
import { LifecycleActions } from '@/panels/tasks/LifecycleActions'
import { NewRoleDialog, type RoleOwner } from '@/panels/tasks/RolePicker'
import { SessionFields } from '@/panels/tasks/SessionFields'
import { Fields, Row } from '@/panels/tasks/SettingsFields'
import { HeldBack } from '@/panels/tasks/StartFacts'
import { TaskLocation } from '@/panels/tasks/TaskLocation'
import type { SettingsRequest } from '@/panels/tasks/commands/types'
import { SettingRows, type RowContext } from '@/panels/tasks/settings-rows'
import { settingsStyle } from '@/panels/tasks/settings-style'
import { useArchive } from '@/panels/tasks/useArchive'
import { useCogState, type SectionId } from '@/panels/tasks/useCogState'
import { useRestartAction } from '@/panels/tasks/useSessionRestart'

/** The tabs in reading order, the most used first. */
const SECTIONS: readonly { id: SectionId; label: string; icon: LucideIcon }[] = [
  { id: 'general', label: 'General', icon: SlidersHorizontal },
  { id: 'access', label: 'Access', icon: KeyRound },
  { id: 'team', label: 'Team', icon: Users },
  { id: 'session', label: 'Session', icon: Activity },
]

/** A confirmation opened from the details leaves them open behind it. */
const keepForDialogs = (e: Event) => {
  if (e.target instanceof Element && e.target.closest('[role="dialog"], [role="alertdialog"]') !== null) {
    e.preventDefault()
  }
}

interface TaskSettingsProps {
  task: Task
  onChanged: () => void
  /** A turn, shell command or background job runs, so the agent cannot be archived yet. */
  busy: boolean
  /** A turn runs, which a session restart stops first. */
  running: boolean
  /** The smaller size compact agent headers use. */
  compact?: boolean
  /** Opened from a header's More menu, so it draws no cog and anchors at the header's end. */
  fromMenu?: boolean
  /** A setting command's request to open a tab or the access dialog. */
  request?: SettingsRequest | null
}

/** The cog's size and wide label; framed agents take the smaller size and no label, Calm no label. */
function cogStyle(compact: boolean | undefined, calm: boolean) {
  if (compact === true) {
    return { size: 'icon-xs' as const, button: undefined, label: 'hidden' }
  }
  return calm
    ? { size: 'icon-sm' as const, button: 'text-muted-foreground', label: 'hidden' }
    : { size: 'icon-sm' as const, button: WIDE_BUTTON, label: WIDE_LABEL }
}

/** The cog that opens the popover, or a bare anchor where a More menu row opens it instead. */
function CogTrigger({ fromMenu, cog }: { fromMenu: boolean; cog: ReturnType<typeof cogStyle> }) {
  if (fromMenu) {
    return (
      <PopoverAnchor asChild>
        <span aria-hidden className="w-0 self-end" />
      </PopoverAnchor>
    )
  }
  return (
    <Hint text="Agent settings: general, access, team and session">
      <PopoverTrigger asChild>
        <Button variant="ghost" size={cog.size} aria-label="Agent settings" className={cog.button}>
          <Settings />
          <span className={cog.label}>Settings</span>
        </Button>
      </PopoverTrigger>
    </Hint>
  )
}

const roleOwner = (task: Task): RoleOwner => ({
  packsPath: `/tasks/${task.id}/context-packs`,
  rolePath: `/tasks/${task.id}/role`,
  name: task.title,
})

/** What is not needed at a glance, behind a cog: a popover, or a bottom sheet on phones. */
/** One tab's rows; an edge with more rows past it fades, so a phone sees the tab scrolls. */
function SectionPanel({ id, className, children }: { id: SectionId; className: string; children: ReactNode }) {
  const { ref, edges } = useScrollEdges('y')
  return (
    <TabsContent
      ref={ref}
      value={id}
      data-fade-top={edges.start ? '' : undefined}
      data-fade-bottom={edges.end ? '' : undefined}
      className={className}
    >
      {children}
    </TabsContent>
  )
}

export const TaskSettings = memo(function TaskSettingsView({
  task,
  onChanged,
  busy,
  running,
  compact,
  fromMenu = false,
  request = null,
}: TaskSettingsProps) {
  const sandboxed = useSandboxed(task)
  const caps = useCapabilities(task)
  const archive = useArchive(task)
  const restart = useRestartAction(task, running, onChanged)
  const [channelCount, setChannelCount] = useState(0)
  const { open, setOpen, section, setSection, accessOpen, setAccessOpen, roleFocus, workspaceFocus, onOpenChange } =
    useCogState(task, request)
  const narrow = useNarrow()
  const [calm] = useCalmLayout()
  const look = settingsStyle(calm)
  const cog = cogStyle(compact, calm)
  const [newRole, setNewRole] = useState<string | null>(null)
  const focusContent = (e: Event) => {
    e.preventDefault()
    if (e.currentTarget instanceof HTMLElement) {
      e.currentTarget.focus()
    }
  }
  const context: RowContext = {
    task,
    caps,
    running,
    sandboxed,
    onChanged,
    role: {
      owner: roleOwner(task),
      focus: roleFocus,
      onNew: (body) => {
        setOpen(false)
        setNewRole(body)
      },
      onLeave: () => {
        setOpen(false)
      },
    },
    workspaceFocus,
    openAccess: () => {
      setOpen(false)
      setAccessOpen(true)
    },
    channels: { count: channelCount, onCount: setChannelCount },
  }
  const panels: Record<SectionId, ReactNode> = {
    general: (
      <Fields>
        <SettingRows tab="general" context={context} />
        <Row label="Folders" stack>
          <TaskLocation task={task} onChanged={onChanged} />
        </Row>
      </Fields>
    ),
    access: (
      <Fields>
        <SettingRows tab="access" context={context} />
        {task.setup !== null && task.setup.withheld.length > 0 && (
          <Row label="Held back" stack>
            <HeldBack setup={task.setup} />
          </Row>
        )}
        {task.outward_count > 0 && <Row label="Outward calls">{task.outward_count}</Row>}
      </Fields>
    ),
    team: (
      <Fields>
        <SettingRows tab="team" context={context} />
      </Fields>
    ),
    session: (
      <SessionFields task={task} running={running}>
        <SettingRows tab="session" context={context} />
      </SessionFields>
    ),
  }
  const tabs = (
    <TabsList variant={look.tabsVariant} aria-label="Sections" className={look.tabsList}>
      {SECTIONS.map(({ id, label, icon: Icon }) => (
        <TabsTrigger key={id} value={id} className={look.tabsTrigger}>
          <Icon aria-hidden />
          {label}
        </TabsTrigger>
      ))}
    </TabsList>
  )
  const details = (
    <Tabs
      value={section}
      onValueChange={(value) => {
        setSection(SECTIONS.find((s) => s.id === value)?.id ?? 'general')
      }}
      role="group"
      aria-label="Agent details"
      className="min-h-0 flex-1 gap-0"
    >
      {look.tabsBand === null ? tabs : <div className={look.tabsBand}>{tabs}</div>}
      {SECTIONS.map(({ id }) => (
        <SectionPanel key={id} id={id} className={look.panel}>
          {panels[id]}
        </SectionPanel>
      ))}
    </Tabs>
  )
  const actions = (
    <div className="grid gap-2">
      {!calm && (
        <ContinueOn
          task={task}
          running={running}
          onChanged={() => {
            setOpen(false)
            onChanged()
          }}
        />
      )}
      <LifecycleActions
        busy={busy}
        onRestart={() => {
          setOpen(false)
          void restart()
        }}
        onArchive={() => {
          setOpen(false)
          void archive()
        }}
      />
    </div>
  )
  return (
    <>
      {narrow ? (
        <>
          {!fromMenu && (
            <Button
              variant="ghost"
              size={cog.size}
              aria-label="Agent settings"
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={() => {
                setOpen(true)
              }}
            >
              <Settings />
            </Button>
          )}
          <Sheet open={open} onOpenChange={onOpenChange}>
            <SheetContent
              side="bottom"
              showCloseButton={false}
              aria-describedby={undefined}
              className={look.sheet}
              tabIndex={-1}
              onOpenAutoFocus={focusContent}
              onFocusOutside={keepForDialogs}
              onPointerDownOutside={keepForDialogs}
            >
              {calm && <div aria-hidden className="mx-auto mt-2 h-1.25 w-9.5 shrink-0 rounded-full bg-input" />}
              <div className={look.sheetHead}>
                <SheetTitle className={look.sheetTitle}>Agent settings</SheetTitle>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Close agent settings"
                  onClick={() => {
                    setOpen(false)
                  }}
                >
                  <X />
                </Button>
              </div>
              {details}
              <div className={look.footer(true)}>{actions}</div>
            </SheetContent>
          </Sheet>
        </>
      ) : (
        <Popover open={open} onOpenChange={onOpenChange}>
          <CogTrigger fromMenu={fromMenu} cog={cog} />
          <PopoverContent
            align="end"
            className={look.popover}
            tabIndex={-1}
            onOpenAutoFocus={focusContent}
            onFocusOutside={keepForDialogs}
            onPointerDownOutside={keepForDialogs}
          >
            {details}
            <div className={look.footer(false)}>{actions}</div>
          </PopoverContent>
        </Popover>
      )}
      {newRole !== null && (
        <NewRoleDialog
          owner={roleOwner(task)}
          initial={newRole}
          onChanged={onChanged}
          onClose={() => {
            setNewRole(null)
          }}
        />
      )}
      {accessOpen && (
        <TaskAccessDialog
          task={task}
          onChanged={onChanged}
          onClose={() => {
            setAccessOpen(false)
          }}
        />
      )}
    </>
  )
})
