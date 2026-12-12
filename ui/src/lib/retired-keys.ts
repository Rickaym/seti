/** Browser storage keys an older Seti wrote that nothing reads any more. */
const RETIRED_KEYS = ['seti.layout', 'seti.agents.grid.prefs'] as const

/** Forgets what an older Seti stored for settings that are gone, such as the layout choice. */
export function forgetRetiredKeys(): void {
  try {
    for (const key of RETIRED_KEYS) {
      localStorage.removeItem(key)
    }
  } catch {
    // Blocked storage holds nothing to forget.
  }
}
