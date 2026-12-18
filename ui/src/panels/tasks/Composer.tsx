import {
  attachmentCount,
  checkComposer,
  confirmationFor,
  textBand,
  type AnalyticsProps,
  type AttachmentRef,
  type ComposerCheck,
} from '@seti/shared'
import { Zap } from 'lucide-react'
import { memo, useRef, useState, type ReactElement } from 'react'
import { apiPost, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { MessageFindBar } from '@/components/find/FindBar'
import { useFind } from '@/components/find/useFind'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-context'
import { useAttachments, type Attachments } from '@/hooks/useAttachments'
import { useCapabilities } from '@/hooks/useCapabilities'
import { useCommandCatalog } from '@/hooks/useCommandCatalog'
import { useCoarsePointer } from '@/hooks/useMedia'
import { useTakeBack } from '@/hooks/usePendingSends'
import { withTokens } from '@/lib/attachments'
import { taskDraftKey } from '@/lib/drafts'
import { keepFocus } from '@/lib/keep-focus'
import type { PendingStore } from '@/lib/pending-sends'
import { toast } from '@/lib/toast'
import { reportUsage } from '@/lib/usage-events'
import { ModOffNotice } from '@/mods/ModOffNotice'
import { runModCommand } from '@/mods/commands'
import { useModSlash, type ModSlash } from '@/mods/slash'
import { AttachButton } from '@/panels/tasks/AttachmentChips'
import { CalmBar, CalmMessageBox, CALM_FIELD } from '@/panels/tasks/CalmMessageBox'
import { CommandField, ComposerStatus } from '@/panels/tasks/CommandField'
import { DraftAttachments } from '@/panels/tasks/DraftChip'
import { SettingCommandCard } from '@/panels/tasks/commands/SettingCommandCard'
import type { CommandHost } from '@/panels/tasks/commands/types'
import { useSettingCommand, type SettingCommand } from '@/panels/tasks/commands/useSettingCommand'
import { calmPlaceholder, HINTS, hintKey } from '@/panels/tasks/composer-hints'

const CONFIRM_TITLES: Partial<Record<ComposerCheck['kind'], string>> = {
  unknown: 'Unknown command',
  partial: 'Unknown command',
  unsupported: 'Command not supported',
  shell: 'Check the shell command',
}

const canSend = (draft: string, check: ComposerCheck, files: number) =>
  (draft.trim() !== '' || files > 0) && (check.kind !== 'shell' || check.command !== '')

/** What stays in the box once a shell command went out: the text typed after it meanwhile. */
const afterSend = (now: string, sent: string) => (now.startsWith(sent) ? now.slice(sent.length).trimStart() : now)

const withRefs = ({ prompt, attachments = [] }: { prompt: string; attachments?: AttachmentRef[] }) => ({
  prompt,
  attachments,
})

const COMMAND_FILES = 'Attachments go with messages, not with commands. Drop them to run this.'

/** Why the draft cannot go out: files with a command, or a command while the agent works. */
function refusal(check: ComposerCheck, attachments: Attachments, agentRunning: boolean, touch: boolean): string | null {
  if (check.kind === 'text') {
    return null
  }
  if (attachments.items.length > 0) {
    return COMMAND_FILES
  }
  return agentRunning ? busyRefusal(check, touch) : null
}

/** Why the draft cannot go out while the agent works; plain messages queue for it instead. */
function busyRefusal(check: Exclude<ComposerCheck, { kind: 'text' }>, touch: boolean): string {
  const what = check.kind === 'shell' ? 'Shell commands' : 'Slash commands'
  return `${what} wait until the agent finishes its turn. ${touch ? 'Stop ends it.' : 'Esc stops it.'}`
}

/**
 * Why the draft cannot go out: a setting command runs even while the agent works, and a mod's
 * slash command may wait while its mod is off or busy.
 */
function draftRefusal(
  setting: boolean,
  modSlash: ModSlash | null,
  waiting: string | null,
  ...rest: Parameters<typeof refusal>
): string | null {
  if (setting) {
    return rest[1].items.length > 0 ? COMMAND_FILES : null
  }
  if (modSlash?.kind === 'off') {
    return `${modSlash.mod.name} is off`
  }
  if (modSlash?.kind === 'lacks') {
    return modSlash.reason
  }
  if (modSlash !== null) {
    return rest[1].items.length > 0 ? COMMAND_FILES : waiting
  }
  return refusal(...rest)
}

/** The choices for the word of a Seti command being typed, and how one is picked. */
const wordChoices = (setting: SettingCommand | null) => ({
  completion: setting?.completion ?? null,
  onPickWord: setting?.pick,
})

/** What the send button does with the draft. */
type SendMode = 'shell' | 'action' | 'queue' | 'send'

function sendMode(check: ComposerCheck, agentRunning: boolean, command: boolean, modSlash: ModSlash | null): SendMode {
  if (command || modSlash !== null) {
    return 'action'
  }
  if (check.kind === 'shell') {
    return 'shell'
  }
  return agentRunning ? 'queue' : 'send'
}

const SEND_LABEL: Record<SendMode, string> = {
  shell: 'Run shell command',
  action: 'Run command',
  queue: 'Queue message',
  send: 'Send',
}

/** What a send from the reply box is, by kind alone, for usage events. */
function sentKind(check: ComposerCheck): AnalyticsProps<'composer_sent'>['kind'] {
  if (check.kind === 'shell') {
    return 'shell'
  }
  return check.kind === 'text' ? 'message' : 'runtime_command'
}

const sendLabelOf = (mode: SendMode, slash: ModSlash | null) =>
  slash?.kind === 'run' ? slash.command.title : SEND_LABEL[mode]

/** The composer's status, or why a mod's slash command cannot run while its mod is off. */
function SlashStatus({ slash, children }: { slash: ModSlash | null; children: ReactElement }): ReactElement {
  return slash?.kind === 'off' ? <ModOffNotice mod={slash.mod} /> : children
}

/** Stops the turn and sends the draft instead, beside the box while the agent works. */
function InterruptButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return (
    <Hint text="Stop the agent's turn and send this instead (Alt+Enter)" side="top">
      <Button
        size="sm"
        variant="outline"
        aria-label="Interrupt and send"
        className={CALM_INTERRUPT}
        onMouseDown={keepFocus}
        onClick={onClick}
        disabled={disabled}
      >
        <Zap />
        <span className="max-md:hidden">Interrupt</span>
      </Button>
    </Hint>
  )
}

const CALM_INTERRUPT = 'rounded-control pointer-coarse:min-h-11 pointer-coarse:min-w-11'

/**
 * The reply box of a task: messages and slash commands go to the agent and `!` commands run here.
 * Seti's setting commands and a mod's slash command, such as the side chat's, run in Seti and
 * never reach the agent.
 */
export const Composer = memo(function ComposerView({
  host,
  agentRunning,
  compacting,
  shellRunning,
  draft,
  onDraftChange: setDraft,
  sends,
  onStop,
}: {
  /** The agent, and what its view lends the setting commands. */
  host: CommandHost
  agentRunning: boolean
  compacting: boolean
  shellRunning: boolean
  /** Kept by the task view, which fills it with the prompt of a rewind. */
  draft: string
  onDraftChange: (draft: string) => void
  /** Sends messages one at a time and shows them in the transcript until their rows arrive. */
  sends: PendingStore
  /** Stops the turn or the shell command, which the box offers in place of Send. */
  onStop: () => void
}) {
  const { id: taskId, cwd } = host.task
  const rewind = useCapabilities(host.task)?.rewind !== false
  const confirm = useConfirm()
  const touch = useCoarsePointer()
  const box = useRef<HTMLDivElement>(null)
  const find = useFind()
  const [sending, setSending] = useState(false)
  const attachments = useAttachments(taskDraftKey(taskId), draft, setDraft)
  const latestDraft = useTakeBack(sends, draft, setDraft, attachments.restore)
  const commands = useCommandCatalog(`/tasks/${taskId}/commands`, draft.trimStart().startsWith('/'))
  const check = checkComposer(draft, commands.commands)
  const { slash: modSlash, ui: slashUi } = useModSlash(draft, taskId)
  const [typedText, setTypedText] = useState<string | null>(null)
  const [setting, settingDialog] = useSettingCommand(host, draft, typedText, (text, byUser) => {
    setDraft(text)
    setTypedText(byUser ? text : null)
  })
  const files = attachments.items.length
  const shell = check.kind === 'shell'
  const mode = sendMode(check, agentRunning, setting !== null, modSlash)
  const refused = draftRefusal(setting !== null, modSlash, slashUi.waiting, check, attachments, agentRunning, touch)
  const blocked =
    shellRunning || sending || refused !== null || attachments.pending !== null || !canSend(draft, check, files)

  const report = (kind: AnalyticsProps<'composer_sent'>['kind'], interrupt = false) => {
    const interrupted = kind !== 'shell' && agentRunning && interrupt
    const props = {
      kind,
      length: textBand(draft.trim().length),
      attachments: attachmentCount(files),
      interrupt: interrupted,
    }
    reportUsage('composer_sent', { ...props, while_running: agentRunning })
  }
  const send = async (interrupt: boolean, trusted = true) => {
    if (blocked) {
      return
    }
    if (setting?.submit(trusted) === true) {
      report('seti_command')
      return
    }
    if (modSlash?.kind === 'run') {
      report('mod_command')
      setDraft('')
      void runModCommand(modSlash.mod, modSlash.command, modSlash.args, { agent: taskId })
      return
    }
    const question = confirmationFor(check)
    const label = shell ? 'Run anyway' : 'Send anyway'
    const title = CONFIRM_TITLES[check.kind] ?? 'Confirm'
    if (question !== null && !(await confirm({ title, message: question, confirmLabel: label }))) {
      return
    }
    report(sentKind(check), interrupt)
    if (check.kind !== 'shell') {
      sends.add({
        text: draft,
        ...withRefs(attachments.message(draft)),
        files: attachments.items,
        interrupt: agentRunning && interrupt,
      })
      attachments.sent()
      setDraft('')
      return
    }
    setSending(true)
    const sent = draft
    try {
      await apiPost(`/tasks/${taskId}/shell`, { command: check.command })
      setDraft(afterSend(latestDraft.current, sent))
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setSending(false)
    }
  }

  const state = { agentRunning, compacting, shellRunning, rewind }
  const status = (
    <ComposerStatus
      check={check}
      commands={commands}
      shellCwd={cwd}
      idle={attachments.pending}
      refused={refused}
      action={slashUi.status}
    />
  )
  const field = (
    <CommandField
      value={draft}
      onChange={setDraft}
      onTyped={setTypedText}
      onPicked={(text) => {
        setTypedText(typedText === draft ? text : null)
      }}
      onEscape={() => setting?.dismiss() === true}
      {...wordChoices(setting)}
      commands={commands}
      label="Reply"
      placeholder={calmPlaceholder(state, touch)}
      rows={2}
      className={CALM_FIELD}
      disabled={shellRunning}
      placement="above"
      primary
      onSubmit={(trusted) => void send(false, trusted)}
      enterSends={!touch}
      onAltSubmit={agentRunning ? (trusted) => void send(true, trusted) : undefined}
      attach={{ text: attachments.addText, files: attachments.addFiles }}
      find={find}
    />
  )
  const attach = (
    <AttachButton
      disabled={shellRunning}
      onFiles={(picked) => {
        setDraft(withTokens(draft, attachments.addFiles(picked)))
      }}
    />
  )
  const interruptButton = (
    <InterruptButton
      disabled={blocked || mode === 'action'}
      onClick={() => {
        void send(true)
      }}
    />
  )
  const above = (
    <>
      <SettingCommandCard command={setting} dialog={settingDialog} />
      <SlashStatus slash={modSlash}>{status}</SlashStatus>
      <MessageFindBar find={find} editable={!shellRunning} />
    </>
  )
  return (
    <CalmMessageBox
      box={box}
      above={above}
      attachments={<DraftAttachments attachments={attachments} />}
      field={field}
      bar={
        <CalmBar
          host={host}
          attach={attach}
          find={find}
          touch={touch}
          interrupt={interruptButton}
          running={{ agent: agentRunning, shell: shellRunning }}
          typed={{ draft, files }}
          onStop={onStop}
          send={{
            label: sendLabelOf(mode, modSlash),
            disabled: blocked,
            onSend: (trusted) => void send(false, trusted),
          }}
        />
      }
      hint={HINTS[hintKey(state, touch)][1]}
      touch={touch}
    />
  )
})
