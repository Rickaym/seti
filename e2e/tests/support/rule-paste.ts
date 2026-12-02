import type { APIRequestContext } from '@playwright/test'
import type { PermissionPolicy } from '@seti/shared'
import { apiData } from './fixtures.js'

/** The owner's own paste: ten Gmail tools on one line. */
export const GMAIL_PASTE =
  'mcp__gmail__send_message mcp__gmail__reply mcp__gmail__forward mcp__gmail__create_filter mcp__gmail__trash_message mcp__gmail__trash_thread mcp__gmail__mark_message_spam mcp__gmail__mark_thread_spam mcp__gmail__apply_sensitive_message_label mcp__gmail__apply_sensitive_thread_label'

export const GMAIL_RULES = GMAIL_PASTE.split(' ')

/** Removes every global rule the paste names, whatever its mode. */
export async function removeGmailRules(request: APIRequestContext): Promise<void> {
  const policy = await apiData<PermissionPolicy>(request, '/permissions')
  for (const rule of policy.rules.filter((each) => GMAIL_RULES.includes(each.rule))) {
    await request.delete(`/api/permissions/rules/${String(rule.id)}`)
  }
}
