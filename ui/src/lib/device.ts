const DEVICE_KEY = 'seti.device.id'

let fallback: string | null = null

/** This browser's own id, kept in storage so its push subscription and focus reports match. */
export function deviceId(): string {
  try {
    const stored = localStorage.getItem(DEVICE_KEY)
    if (stored !== null && /^[A-Za-z0-9_-]{8,64}$/.test(stored)) {
      return stored
    }
    const made = crypto.randomUUID()
    localStorage.setItem(DEVICE_KEY, made)
    return made
  } catch {
    fallback ??= crypto.randomUUID()
    return fallback
  }
}
