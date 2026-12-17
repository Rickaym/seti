/** What Seti records about agents' desks: saves, on and off, and the cards agents show or try to. */
export const DESK_AUDIT_KINDS = [
  'task.desk_saved',
  'task.desk_removed',
  'task.desk_enabled',
  'task.desk_disabled',
  'task.desk_card_shown',
  'task.desk_card_refused',
  'task.desk_submitted',
  'task.desk_nudged',
  'task.desk_unanswered',
] as const
