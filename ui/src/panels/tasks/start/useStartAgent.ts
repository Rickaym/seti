import { checkComposer, confirmationFor, type StartAgentInput, type Task } from '@seti/shared'
import { useState } from 'react'
import { apiSend, errorText } from '@/api'
import { useFind } from '@/components/find/useFind'
import { useConfirm } from '@/components/ui/confirm-context'
import { useAttachments } from '@/hooks/useAttachments'
import { useCapabilities } from '@/hooks/useCapabilities'
import { useClientSend } from '@/hooks/useClientSend'
import { useCommandCatalog } from '@/hooks/useCommandCatalog'
import { useDraft } from '@/hooks/useDraft'
import { useCoarsePointer } from '@/hooks/useMedia'
import { useStartPick } from '@/hooks/useStartPick'
import { useTasks } from '@/hooks/useTasks'
import { useCurrentWorkspace } from '@/hooks/useWorkspaces'
import { NEW_TASK_PROMPT } from '@/lib/drafts'
import { navigate } from '@/lib/route'
import { pickFields } from '@/lib/runtime-pick'
import { toast } from '@/lib/toast'

const SHELL_IN_PROMPT =
  'Shell commands only run in an existing agent, so the new agent gets this as a message. Start anyway?'

/** The new agent joins the workspace the list shows. */
const inWorkspace = (input: StartAgentInput, workspaceId: string | null): StartAgentInput =>
  workspaceId === null ? input : { ...input, workspace_id: workspaceId }

/** The first message as it was sent, and the id its stored row carries. */
export interface FirstMessage {
  clientId: string
  text: string
}

/** How the start page takes the message into its chat while the agent is set up. */
export interface StartFlow {
  /** The message is on its way; the page shows it as sent. */
  onSending: (text: string) => void
  onCreated: (task: Task, first: FirstMessage) => void
  /** The start failed after its toast; the page puts the message back. */
  onFailed: (text: string) => void
}

/** The start page's draft and choices, and the one start that sends them and opens the agent. */
export function useStartAgent() {
  const confirm = useConfirm()
  const touch = useCoarsePointer()
  const { refresh } = useTasks()
  const { currentId } = useCurrentWorkspace()
  const [prompt, setPrompt] = useDraft(NEW_TASK_PROMPT, '')
  const attachments = useAttachments(NEW_TASK_PROMPT, prompt, setPrompt)
  const find = useFind()
  const [starting, setStarting] = useState(false)
  const [sandboxed, setSandboxed] = useState(true)
  const [role, setRole] = useState<string | null>(null)
  const { pick, setPick, runtimeHint } = useStartPick()
  const canUnsandbox = useCapabilities(pick)?.unsandboxed !== false
  const clientSend = useClientSend()
  const commands = useCommandCatalog('/commands', prompt.trimStart().startsWith('/'))
  const check = checkComposer(prompt, commands.commands)
  const files = attachments.items.length
  const ready = (prompt.trim() !== '' || files > 0) && !starting && attachments.pending === null

  /**
   * Sends the draft as the new agent's first message. The start page passes `flow` to take the
   * text into its chat at once and open the agent itself; without it the draft clears and the
   * agent opens.
   */
  const start = async (flow?: StartFlow) => {
    if (!ready) {
      return
    }
    const question = check.kind === 'shell' ? SHELL_IN_PROMPT : confirmationFor(check)
    if (
      question !== null &&
      !(await confirm({ title: 'Check the message', message: question, confirmLabel: 'Start anyway' }))
    ) {
      return
    }
    const sent = prompt
    setStarting(true)
    const body = {
      ...inWorkspace(attachments.message(sent), currentId),
      ...(sandboxed || !canUnsandbox ? {} : { sandbox: false }),
      ...(role === null ? {} : { role }),
      ...pickFields(pick),
    }
    flow?.onSending(sent)
    try {
      const { task, clientId } = await clientSend.run(JSON.stringify(body), async (id, options) => ({
        task: await apiSend<Task>('/tasks/start', { ...body, client_id: id }, options),
        clientId: id,
      }))
      attachments.sent()
      setSandboxed(true)
      setRole(null)
      if (flow === undefined) {
        setPrompt('')
        refresh()
        navigate('agents', task.id, { force: true })
        return
      }
      flow.onCreated(task, { clientId, text: sent })
      refresh()
    } catch (e) {
      toast.error(errorText(e))
      setStarting(false)
      flow?.onFailed(sent)
    }
  }

  return {
    touch,
    prompt,
    setPrompt,
    attachments,
    find,
    starting,
    sandboxed,
    setSandboxed,
    role,
    setRole,
    pick,
    setPick,
    runtimeHint,
    canUnsandbox,
    retrying: clientSend.retrying,
    setStarting,
    commands,
    check,
    files,
    ready,
    start,
  }
}

export type StartAgent = ReturnType<typeof useStartAgent>
