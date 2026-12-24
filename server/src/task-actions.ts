import {
  formatBytes,
  listedSubtasks,
  prStates,
  sendMessageInput,
  switchBackPrompt,
  switchableModel,
  type AuditDetail,
  type PromptAttachment,
  type SendMessageInput,
  type Subtask,
  type Task,
  type TaskListEntry,
  type updateTaskInput,
  type WorkspaceEntry,
} from '@seti/shared'
import type { z } from 'zod'
import { resetTaskAccess } from './access-reset.js'
import { awaitTurnEnd, dropWait } from './agent-waits.js'
import { removeTaskFiles } from './archive-files.js'
import { auditMessage, auditTask } from './audit.js'
import { sendKey, sendOnce } from './client-sends.js'
import { messages, tasks } from './db.js'
import { setTaskDocker } from './docker-switch.js'
import { retryLastPrompt } from './dropped-prompt.js'
import { refuseOnSelf, refuseOtherAgent, refusePromptAsUser } from './ea-guard.js'
import { hostNetworkChange, setTaskHostNetwork } from './host-network.js'
import { HttpError } from './http.js'
import { setInputMode } from './inputs.js'
import { setTaskFolder } from './list-folders.js'
import { slashRefusal } from './mods/commands.js'
import { setTaskNotificationsMuted } from './notifications.js'
import { setTaskScrubOutput } from './output-scrub-task.js'
import { setTaskUnsandboxedProxy } from './proxy-switch.js'
import { removeQueued } from './queued-removal.js'
import { quietLinksByTask, quietPrOf } from './quiet-prs.js'
import { endSession, openQuerySince, runTurn, sessionState, stopSessionTask } from './runner.js'
import { changeSetiControl } from './seti-control-note.js'
import { closeAgentChats } from './side-chat/chats.js'
import { desks } from './store/desks.js'
import { prWatch } from './store/pr-watch.js'
import { workspaceRows } from './store/workspaces.js'
import { agentTodos, forgetSubtasks, subtaskBriefs, subtaskOf } from './subtask-cache.js'
import { linkSubtaskPr, publishSubtasks, unlinkSubtaskPr } from './subtask-prs.js'
import {
  dropTaskHomeAccess,
  linkTaskPr,
  renameTask,
  requireTask,
  setTaskColor,
  setTaskPinned,
  setTaskProfile,
  setTaskSandbox,
} from './tasks.js'
import { endAgentTerminals } from './terminal.js'
import { forgetUnfollowedTitles } from './threads/thread-names.js'
import { askedQuestion } from './turn-asking.js'
import { placeAttachments, refuseCommandAttachments } from './uploads.js'
import { setTaskWorkers } from './workers-switch.js'
import { countWorkspaces, setTaskWorkspace } from './workspaces.js'

/** Most rows yield no line or share one with a tool result, so read several rows per line. */
export { stopTask, taskDigest, transcriptPage } from './task-transcript.js'

/**
 * Every agent that is not archived, with the states of the PRs linked to it or its subagents, and
 * its PR that went quiet while it rests.
 */
export async function taskListEntries(): Promise<TaskListEntry[]> {
  const [list, states, links, enabled] = await Promise.all([
    tasks.list(),
    prWatch.allTaskStates(),
    quietLinksByTask(),
    desks.enabledIds(),
  ])
  const now = Date.now()
  return Promise.all(
    list.map(async (task) => {
      const background = sessionState(task.id).background
      const subtasks = await subtaskBriefs(task.id, openQuerySince(task.id))
      const shown = new Set([...task.pr_urls, ...subtasks.flatMap((subtask) => subtask.pr_urls)])
      return {
        ...task,
        ...listedSubtasks(subtasks),
        ...(background > 0 ? { background_work: background } : {}),
        ...(enabled.has(task.id) ? { desk_enabled: true } : {}),
        todos: await agentTodos(task.id),
        pr_states: prStates(states.get(task.id) ?? {}, shown),
        question: await askedQuestion(task),
        quiet_pr: quietPrOf(task, links.get(task.id) ?? [], now),
      }
    }),
  )
}

/** Every workspace with its counts of active agents and of agents that need the user. */
export async function listWorkspaces(): Promise<WorkspaceEntry[]> {
  const [list, agents] = await Promise.all([workspaceRows.list(), taskListEntries()])
  return countWorkspaces(list, agents)
}

/** Applies each field the change carries, as the agent's settings do one at a time. */
export async function updateTask(id: string, input: z.output<typeof updateTaskInput>): Promise<Task> {
  refuseOtherAgent(id)
  const changes: [unknown, (task: Task) => Promise<void>][] = [
    [input.pinned, async (task) => setTaskPinned(task, input.pinned ?? task.pinned)],
    [input.title, async (task) => renameTask(task, input.title ?? task.title)],
    [input.input_mode, async (task) => setInputMode(task, input.input_mode ?? task.input_mode)],
    [input.sandbox, async (task) => setTaskSandbox(task, input.sandbox ?? task.sandbox)],
    [input.home_access, dropTaskHomeAccess],
    [
      input.unsandboxed_proxy,
      async (task) => setTaskUnsandboxedProxy(task, input.unsandboxed_proxy ?? task.unsandboxed_proxy),
    ],
    [input.host_network, async (task) => setTaskHostNetwork(task, hostNetworkChange(input))],
    [input.profile_id, async (task) => setTaskProfile(task, input.profile_id ?? task.profile_id)],
    [
      input.reset_access,
      async (task) => {
        await resetTaskAccess(task)
      },
    ],
    [input.seti_control, async (task) => changeSetiControl(task, input.seti_control ?? task.seti_control)],
    [input.workers, async (task) => setTaskWorkers(task, input.workers ?? task.workers)],
    [input.docker, async (task) => setTaskDocker(task, input.docker ?? task.docker)],
    [input.scrub_output, async (task) => setTaskScrubOutput(task, input.scrub_output ?? false)],
    [input.color, async (task) => setTaskColor(task, input.color === undefined ? task.color : input.color)],
    [input.workspace_id, async (task) => setTaskWorkspace(task, input.workspace_id ?? task.workspace_id)],
    [input.folder, async (task) => setTaskFolder(task, input.folder === undefined ? task.folder : input.folder)],
    [
      input.notifications_muted,
      async (task) => setTaskNotificationsMuted(task, input.notifications_muted ?? task.notifications_muted),
    ],
  ]
  for (const [value, apply] of changes) {
    if (value !== undefined) {
      await apply(await requireTask(id))
    }
  }
  return requireTask(id)
}

/** Sends a message to the task's agent, as the user does from its composer; once per client id. */
export async function sendTaskMessage(id: string, raw: SendMessageInput): Promise<Task> {
  refusePromptAsUser()
  const input = sendMessageInput.parse(raw)
  return sendOnce(sendKey('task_message', id, input.client_id), async () => deliverMessage(id, input), {
    save: () => null,
    load: async () => requireTask(id),
  })
}

/** A shared message's origin and its files by name and size, never their contents. */
const shareDetail = (via: 'share' | undefined, files: readonly PromptAttachment[]): AuditDetail =>
  via === undefined ? {} : { via, files: files.map((file) => `${file.name} (${formatBytes(file.size)})`) }

async function deliverMessage(id: string, input: z.output<typeof sendMessageInput>): Promise<Task> {
  const refusal = slashRefusal(input.prompt)
  if (refusal !== null) {
    throw new HttpError(400, refusal)
  }
  refuseCommandAttachments(input.prompt, input.attachments)
  const { prompt, attachments } = await placeAttachments(id, input.prompt, input.attachments)
  const wait = input.notify_when_done ? await awaitTurnEnd(await requireTask(id)) : null
  try {
    const outcome = await runTurn(id, prompt, {
      interrupt: input.interrupt,
      attachments,
      ...(input.client_id === undefined ? {} : { clientId: input.client_id }),
    })
    await auditMessage(await requireTask(id), prompt, outcome, shareDetail(input.via, attachments))
  } catch (e) {
    if (wait !== null) {
      await dropWait(wait)
    }
    throw e
  }
  return requireTask(id)
}

/**
 * Sends the task's stored last message again, as after a turn that failed. It takes no text, so
 * the EA and agents may ask for it: no new words go out in anyone's name.
 */
export async function retryTask(id: string): Promise<Task> {
  refuseOtherAgent(id)
  refuseOnSelf(id, 'retry the turn of')
  const { prompt, outcome } = await retryLastPrompt(id)
  await auditMessage(await requireTask(id), prompt, outcome, { retry: true })
  return requireTask(id)
}

/**
 * Sends /model with the model Claude Code fell back from, as the Switch back button does. Like a
 * retry it takes no text, so the EA and agents may ask for it; a running turn refuses it.
 */
export async function switchBackModel(id: string): Promise<Task> {
  refuseOtherAgent(id)
  refuseOnSelf(id, 'switch back the model of')
  const fallback = (await requireTask(id)).model_fallback
  if (fallback === null || !switchableModel(fallback.original_model)) {
    throw new HttpError(409, 'The agent is not on a fallback model')
  }
  const prompt = switchBackPrompt(fallback.original_model)
  const outcome = await runTurn(id, prompt)
  await auditMessage(await requireTask(id), prompt, outcome, { switch_back: true })
  return requireTask(id)
}

/** Takes back a message queued for the running turn before the agent reads it. */
export async function takeBackQueued(task: Task, messageId: number): Promise<Task> {
  const row = await messages.get(task.id, messageId)
  if (row?.kind !== 'prompt') {
    throw new HttpError(404, 'Message not found')
  }
  await removeQueued(task.id, messageId)
  await auditTask('task.queued_message_removed', task, { prompt: row.payload.text })
  return requireTask(task.id)
}

/** Ends the task's session with the subagents and commands still running after its turn. */
export async function endTaskSession(id: string): Promise<Task> {
  refuseOnSelf(id, 'end the background work of')
  if (!sessionState(id).open) {
    throw new HttpError(409, 'The agent has no open session')
  }
  await endSession(id)
  await auditTask('task.session_ended', await requireTask(id))
  return requireTask(id)
}

export async function requireSubtask(taskId: string, toolUseId: string): Promise<Subtask> {
  const subtask = await subtaskOf((await requireTask(taskId)).id, toolUseId, openQuerySince(taskId))
  if (!subtask) {
    throw new HttpError(404, 'Subtask not found')
  }
  return subtask
}

/** Links a PR to one subagent of the task, and to the task itself. */
export async function linkSubtaskPrUrl(taskId: string, toolUseId: string, url: string): Promise<Subtask> {
  const subtask = await requireSubtask(taskId, toolUseId)
  await linkTaskPr(taskId, url)
  await linkSubtaskPr(taskId, url, subtask, 'user')
  await publishSubtasks(taskId, openQuerySince(taskId))
  return requireSubtask(taskId, toolUseId)
}

/** Unlinks a PR from one subagent of the task; the task keeps its own link. */
export async function unlinkSubtaskPrUrl(taskId: string, toolUseId: string, url: string): Promise<Subtask> {
  const subtask = await requireSubtask(taskId, toolUseId)
  if (!(await unlinkSubtaskPr(taskId, url, subtask))) {
    throw new HttpError(404, 'That pull request is not linked to this subagent')
  }
  await publishSubtasks(taskId, openQuerySince(taskId))
  return requireSubtask(taskId, toolUseId)
}

/** Stops one running subagent of the task. */
export async function stopSubtask(id: string, toolUseId: string): Promise<Subtask> {
  const subtask = await requireSubtask(id, toolUseId)
  if (subtask.status !== 'running' || subtask.sdk_task_id === null) {
    throw new HttpError(409, 'That subagent is not running')
  }
  if (!(await stopSessionTask(id, subtask.sdk_task_id))) {
    throw new HttpError(409, 'The session that ran this subagent has ended')
  }
  await auditTask('task.subtask_stopped', await requireTask(id), { subtask: subtask.description })
  return requireSubtask(id, toolUseId)
}

/** Deletes the task with its transcript, worktrees and session. */
export async function deleteTask(task: Task): Promise<void> {
  refuseOnSelf(task.id, 'delete')
  await endSession(task.id)
  endAgentTerminals(task.id, 'deleted')
  closeAgentChats(task.id)
  await removeTaskFiles(task)
  await forgetUnfollowedTitles(new Date().toISOString(), task.id)
  await tasks.remove(task.id)
  forgetSubtasks(task.id)
  await auditTask('task.deleted', task)
}
