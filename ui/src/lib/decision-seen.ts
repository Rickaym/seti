import { apiPostEmpty } from '@/api'
import { decisionTag, isDecisionTag } from '@/lib/decision-link'
import { deviceId } from '@/lib/device'

const seen = new Set<string>()

async function notifications(tag?: string): Promise<Notification[]> {
  if (!('serviceWorker' in navigator)) {
    return []
  }
  const registration = await navigator.serviceWorker.getRegistration()
  return (await registration?.getNotifications(tag === undefined ? {} : { tag })) ?? []
}

/** Observing multiple fields of a question group counts once. An open is a separate event. */
export async function reportSeen(tag: string, opened = false): Promise<void> {
  if (!opened && seen.has(tag)) {
    return
  }
  seen.add(tag)
  if (seen.size > 200) {
    seen.delete([...seen][0] ?? '')
  }
  void notifications(tag)
    .then((shown) => {
      for (const notification of shown) {
        if (notification.tag === tag) {
          notification.close()
        }
      }
    })
    .catch(() => undefined)
  try {
    await apiPostEmpty('/notifications/requests/seen', opened ? { tag, opened, device_id: deviceId() } : { tag })
  } catch {
    seen.delete(tag)
  }
}

/** Web Push requires a secure context. Keep local-only HTTP installs usable without Web Crypto. */
export function cardSeen(key: string): void {
  if ('subtle' in crypto) {
    void decisionTag(key)
      .then(async (tag) => reportSeen(tag))
      .catch(() => undefined)
  }
}

/** Recheck after enumerating the tray so a push that beat the previous poll isn't lost. */
export async function reconcileDecisions(currentTags: () => Promise<ReadonlySet<string> | null>): Promise<void> {
  const shown = (await notifications()).filter((notice) => isDecisionTag(notice.tag))
  if (shown.length === 0) {
    return
  }
  const current = await currentTags()
  if (current === null) {
    return
  }
  for (const notification of shown) {
    if (!current.has(notification.tag) || seen.has(notification.tag)) {
      notification.close()
    }
  }
}
