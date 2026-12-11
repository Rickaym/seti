/**
 * Claude Code deletes transcripts older than `cleanupPeriodDays`, 30 by default, from the
 * sessions folder all its processes on the machine share, agents' included. Each process Seti
 * starts keeps them ten years instead, so an agent idle for weeks can still resume its work.
 */
export const KEEP_SESSIONS = { cleanupPeriodDays: 3650 }
