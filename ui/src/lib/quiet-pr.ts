import type { QuietPr } from '@seti/shared'

const DAY_MS = 86_400_000
const NUMBER = /\/pull\/(\d+)$/

/** Whole days since the PR went quiet, at least one. */
function quietDays(quiet: Pick<QuietPr, 'since'>, now = Date.now()): number {
  return Math.max(1, Math.floor((now - Date.parse(quiet.since)) / DAY_MS))
}

/** "PR #12 quiet for 4 days", as the row's mark and Home say it. */
export function quietText(quiet: Pick<QuietPr, 'url' | 'since'>, now = Date.now()): string {
  const number = NUMBER.exec(quiet.url)?.[1]
  const pr = number === undefined ? 'PR' : `PR #${number}`
  const days = quietDays(quiet, now)
  return `${pr} quiet for ${String(days)} ${days === 1 ? 'day' : 'days'}`
}
