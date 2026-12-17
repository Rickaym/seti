/** The audit kinds of dreams: nightly runs, their memory changes, undo and the friction ledger. */
export const DREAM_AUDIT_KINDS = [
  'dream.started',
  'dream.now',
  'dream.ended',
  'dream.memory_changed',
  'dream.reverted',
  'dream.settings_changed',
  'dream.opt_changed',
  'dream.night_planned',
  'dream.night_ended',
  'dream.night_missed',
  'dream.restored',
  'dream.trash_purged',
  'dream.tidy_undone',
  'dream.notes_cleaning',
  'dream.notes_cleaned',
  'dream.friction_built',
] as const
