import type { AuditedCall, AuditedCalls, AuditedCallsQuery, AuditedSeen, AuditedSeenInput } from '@seti/shared'
import { audit } from './audit.js'
import { tasks } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { HttpError } from './http.js'
import { addPermissionRules } from './permission-rules.js'
import { auditedCalls } from './store/audited-calls.js'

/** The calls Audit rules let run, newest first; the EA reads them too. */
export const listAudited = async (query: AuditedCallsQuery): Promise<AuditedCalls> => auditedCalls.list(query)

/** Marks records seen; it changes no rule and deletes nothing. */
export async function markAuditedSeen(input: AuditedSeenInput): Promise<AuditedSeen> {
  refuseDelegates('mark audited calls seen')
  const seen = await audit.recordWith(
    async (tx) => auditedCalls.see(tx, input),
    (count) =>
      count === 0
        ? null
        : {
            actor: 'user',
            kind: 'system.audited_calls_seen',
            subject_type: 'system',
            summary: `Marked ${String(count)} audited call${count === 1 ? '' : 's'} seen`,
            detail: { count, ...('ids' in input ? { records: input.ids } : { through: input.through }) },
          },
  )
  return { seen }
}

/** Turns the Audit rule behind a record back into an Ask rule, where it was. */
export async function askNextTime(id: string): Promise<AuditedCall> {
  refuseDelegates('change permission rules')
  const call = await auditedCalls.get(id)
  if (call === undefined) {
    throw new HttpError(404, 'No such audited call')
  }
  if (call.rule_now !== 'audit') {
    throw new HttpError(409, 'This rule is no longer an Audit rule; look at it in Settings > Permissions')
  }
  const task = call.rule_global || call.task_id === null ? undefined : await tasks.get(call.task_id)
  if (!call.rule_global && task === undefined) {
    throw new HttpError(409, 'The agent whose rule this is was deleted')
  }
  await addPermissionRules(task ?? null, { behavior: 'ask', rules: [call.rule] })
  return (await auditedCalls.get(id)) ?? call
}
