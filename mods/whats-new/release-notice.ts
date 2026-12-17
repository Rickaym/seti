import type { ChangelogStatus, SetiUpdate } from '@seti/mod-api'

/** The status the mod serves: Seti's, plus the newer release the user dismissed the notice of. */
export interface WhatsNewStatus extends ChangelogStatus {
  dismissed_release: string | null
}

/** A newer release the user has not dismissed, and whether its notes ask something of them. */
export interface ReleaseNotice {
  version: string
  upgradeNotes: boolean
}

const VERSION = /^\d+\.\d+\.\d+$/

/** The storage key of the release whose notice the user dismissed. */
export const DISMISSED_KEY = 'dismissed-release'

/** The X.Y.Z version a dismissal names, or null for anything else. */
export function versionOf(value: unknown): string | null {
  return typeof value === 'string' && VERSION.test(value) ? value : null
}

/** The notice to show for `update`, or null when no newer release waits or it was dismissed. */
export function releaseNotice(update: SetiUpdate | null, dismissed: string | null): ReleaseNotice | null {
  const release = update?.state === 'available' ? update.release : null
  if (release === null || release.version === dismissed) {
    return null
  }
  return {
    version: release.version,
    upgradeNotes: (release.notes ?? []).some((notes) => notes.upgrade_notes.length > 0),
  }
}

/** The notice's one line, as the status item and the About page say it. */
export const noticeText = (notice: ReleaseNotice): string =>
  `Seti ${notice.version} is available${notice.upgradeNotes ? ' and has upgrade notes' : ''}`
