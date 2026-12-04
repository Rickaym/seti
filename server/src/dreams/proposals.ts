import type { DreamProposalInput, DreamRun, Task } from '@seti/shared'
import { audit } from '../audit.js'
import { dreamCleanups, PROPOSALS_PER_DREAM } from '../store/dream-proposals.js'
import type { Unused } from './idle.js'

/**
 * Notes what a dream proposed for the trash; Seti checks and moves it when the dream ends. The
 * answer tells the dream what happened.
 */
export async function fileProposal(
  task: Pick<Task, 'id' | 'title'>,
  run: Pick<DreamRun, 'id' | 'task_id'>,
  listed: ReadonlyMap<string, Unused>,
  input: DreamProposalInput,
): Promise<string> {
  if ((await dreamCleanups.proposedBy(run.id)) >= PROPOSALS_PER_DREAM) {
    return `Not noted: a dream proposes at most ${String(PROPOSALS_PER_DREAM)} items.`
  }
  const item = listed.get(input.target)
  if (item === undefined) {
    return "Not noted: propose only paths exactly as Seti's list names them."
  }
  const cleanup = await dreamCleanups.add(run, {
    kind: 'trash',
    target: input.target,
    reason: input.reason,
    bytes: item.bytes,
    state: 'pending',
  })
  await audit.record({
    actor: 'system',
    kind: 'dream.proposed',
    subject_type: 'task',
    subject_id: task.id,
    summary: `A dream of ${task.title} proposed the trash for ${input.target}`,
    detail: { run: run.id, cleanup: cleanup.id, target: input.target, bytes: item.bytes },
  })
  return 'Noted. Seti checks it again when the dream ends and moves it into the trash if it passes.'
}
