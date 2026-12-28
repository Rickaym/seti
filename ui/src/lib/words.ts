import type { PermissionBehavior } from '@seti/shared'

/** What each permission rule action is called wherever a rule shows. */
export const BEHAVIOR_TITLE: Record<PermissionBehavior, string> = {
  allow: 'Allow',
  audit: 'Audit',
  ask: 'Ask',
  deny: 'Deny',
  review: 'Review',
}
