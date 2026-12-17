import type { Ref, RefObject } from 'react'
import { MessageFindBar } from '@/components/find/FindBar'
import { FindButton } from '@/components/find/FindButton'
import { withTokens } from '@/lib/attachments'
import { cn } from '@/lib/utils'
import { AttachButton } from '@/panels/tasks/AttachmentChips'
import { CALM_FIELD, CalmMessageBox, CalmSend } from '@/panels/tasks/CalmMessageBox'
import { CommandField, ComposerStatus } from '@/panels/tasks/CommandField'
import { DraftAttachments } from '@/panels/tasks/DraftChip'
import { ModelPicker } from '@/panels/tasks/ModelPicker'
import { calmPlaceholder, HINTS } from '@/panels/tasks/composer-hints'
import { RolePick, SandboxChip, WorkspaceChip } from './StartChips'
import type { StartAgent } from './useStartAgent'

/** The box's choices drawn as its quiet pills, not as framed selects. */
const PILLS = cn(
  '[&_[data-slot=select-trigger]]:h-7 [&_[data-slot=select-trigger]]:rounded-control [&_[data-slot=select-trigger]]:border-0',
  '[&_[data-slot=select-trigger]]:bg-transparent [&_[data-slot=select-trigger]]:px-2.5 [&_[data-slot=select-trigger]]:text-ui',
  '[&_[data-slot=select-trigger]]:text-muted-foreground dark:[&_[data-slot=select-trigger]]:bg-transparent',
  '[&_[data-slot=select-trigger]:hover]:bg-accent dark:[&_[data-slot=select-trigger]:hover]:bg-accent',
  'pointer-coarse:[&_[data-slot=select-trigger]]:min-h-11',
)

/** The box once docked reads as the agent's, whose first turn is about to run. */
const RUNNING = { agentRunning: true, compacting: false, shellRunning: false, rewind: true }

interface StartBoxProps {
  start: StartAgent
  /** The message is sent: the box sits where the agent's chat keeps it and reads as its reply box. */
  launched: boolean
  /** Starts the agent, or once launched sends a message to it. */
  onSend: () => void
  /** What the empty box says under it while nothing is typed. */
  idle: string
  box: RefObject<HTMLDivElement | null>
  chips: Ref<HTMLDivElement>
}

/** The new agent's facts under the box: sandboxed or not, its workspace, the composer status. */
function Facts({ start, idle, chips }: Pick<StartBoxProps, 'start' | 'idle' | 'chips'>) {
  return (
    <div ref={chips} className="flex flex-col gap-2 pt-2">
      <div className="flex flex-wrap gap-1.5">
        <SandboxChip
          on={start.sandboxed}
          onChange={start.setSandboxed}
          canChange={start.canUnsandbox}
          disabled={start.starting}
        />
        <WorkspaceChip />
      </div>
      <ComposerStatus
        check={start.check}
        commands={start.commands}
        shellCwd={null}
        idle={start.attachments.pending ?? idle}
      />
    </div>
  )
}

/** The start page's message box: the chat's own box, with role and model inside it. */
export function StartBox({ start, launched, onSend, idle, box, chips }: StartBoxProps) {
  const { attachments, find, starting, touch } = start
  return (
    <CalmMessageBox
      box={box}
      above={<MessageFindBar find={find} editable />}
      attachments={launched ? null : <DraftAttachments attachments={attachments} />}
      field={
        <CommandField
          value={start.prompt}
          onChange={start.setPrompt}
          commands={start.commands}
          label="Message"
          placeholder={launched ? calmPlaceholder(RUNNING, touch) : 'What should the agent do?'}
          rows={launched ? 2 : 3}
          placement={launched ? 'above' : 'below'}
          primary
          onSubmit={onSend}
          enterSends={!touch}
          attach={launched ? undefined : { text: attachments.addText, files: attachments.addFiles }}
          find={find}
          className={cn(CALM_FIELD, !launched && 'min-h-16')}
        />
      }
      bar={
        <>
          <AttachButton
            disabled={starting}
            onFiles={(chosen) => {
              start.setPrompt(withTokens(start.prompt, attachments.addFiles(chosen)))
            }}
          />
          <div className={cn('flex min-w-0 items-center gap-0.5 overflow-hidden [&>*]:min-w-0', PILLS)}>
            {!launched && <RolePick role={start.role} onChange={start.setRole} disabled={starting} />}
            <ModelPicker pick={start.pick} onChange={start.setPick} disabled={starting} />
          </div>
          <span className="flex-1" />
          {touch && <FindButton find={find} />}
          <CalmSend
            label={launched ? 'Send' : 'Start agent'}
            disabled={launched ? start.prompt.trim() === '' : !start.ready}
            onSend={onSend}
          />
        </>
      }
      {...(launched ? { hint: HINTS.busy[1] } : {})}
      below={!launched && <Facts start={start} idle={idle} chips={chips} />}
      touch={touch}
    />
  )
}
