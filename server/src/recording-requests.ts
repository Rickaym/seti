import type { PermissionRequest } from '@seti/shared'
import { permissionRequests } from './store/permissions.js'

/** The requests being worded, stored and shown now, which a read of the pending ones may miss. */
const recording = new Set<Promise<void>>()

/** Counts a request as being recorded until it shows. */
export async function whileRecording(shown: Promise<void>): Promise<void> {
  recording.add(shown)
  try {
    await shown
  } finally {
    recording.delete(shown)
  }
}

/** The pending requests, once those being recorded when it is called have shown. */
export async function pendingOnceRecorded(): Promise<PermissionRequest[]> {
  await Promise.allSettled(recording)
  return permissionRequests.allPending()
}
