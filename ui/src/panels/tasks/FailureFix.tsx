import type { FailureFix, FailurePage, Task } from '@seti/shared'
import { FolderPlus, MemoryStick, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { SettingsLink } from '@/components/SettingsLink'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { AddFolder } from '@/panels/tasks/AddFolder'
import { AllowHost } from '@/panels/tasks/AllowHost'
import type { SettingsTarget } from '@/panels/tasks/commands/types'

const PAGE_LINKS: Readonly<Record<FailurePage, string>> = {
  runtimes: 'Open Claude Code settings',
  mcp: 'Open MCP servers',
  sandbox: 'Open Sandbox settings',
}

interface FixProps {
  fix: FailureFix
  task: Task
  onChanged: () => void
  /** Opens the agent's access or a tab of its settings; without it those fixes are not offered. */
  openSettings?: ((target: SettingsTarget) => void) | undefined
  className: string
}

/** Add folder with the refused folder filled in, read only unless the user turns that off. */
function AddRefusedFolder({ task, path, onChanged, className }: { task: Task; path: string } & Omit<FixProps, 'fix'>) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="xs" variant="outline" className={className}>
          <FolderPlus />
          Add folder
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" className="w-80 max-w-[calc(100vw-2rem)] text-xs">
        <AddFolder
          task={task}
          initialPath={path}
          onChanged={() => {
            setOpen(false)
            onChanged()
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** The narrowest fix for a failed turn: the switch, folder, host or page that answers its cause. */
export function FailureFixAction({ fix, task, onChanged, openSettings, className }: FixProps) {
  switch (fix.kind) {
    case 'folder':
      return <AddRefusedFolder task={task} path={fix.path} onChanged={onChanged} className={className} />
    case 'host':
      return <AllowHost taskId={task.id} host={fix.host} className={className} />
    case 'page':
      return <SettingsLink page={fix.page}>{PAGE_LINKS[fix.page]}</SettingsLink>
    case 'access':
    case 'memory':
      return openSettings === undefined ? null : (
        <Button
          size="xs"
          variant="outline"
          className={className}
          onClick={() => {
            openSettings(fix.kind === 'access' ? 'access' : 'session')
          }}
        >
          {fix.kind === 'access' ? <ShieldCheck /> : <MemoryStick />}
          {fix.kind === 'access' ? 'Open access' : 'Memory cap'}
        </Button>
      )
  }
}
