/** Every settings card that starts folded, as the `<page>/<title>` its open state is kept under. */
const FOLDED = [
  'ea/Cost and speed',
  'ea/EA context',
  'ea/Tools',
  'ea/Prompt',
  'runtimes/Custom endpoints',
  'permissions/Claude Code rules',
  'permissions/Always refused',
  'permissions/Built-in rules',
  'notifications/Push devices',
  'resources/Agents',
  'resources/Seti components',
  'storage/Agents',
  'storage/Orphans',
  'storage/Trash',
  'sandbox/MCP servers',
  'sandbox/Hidden paths',
]

/** Opens every folded card before the page loads, so specs about a card's content find it. */
export function openFoldedCards(keys: readonly string[]): void {
  try {
    for (const key of keys) {
      localStorage.setItem(`seti.settings.open:${key}`, '1')
    }
  } catch {
    // A sandboxed frame, such as a mod view or a shared page, has no storage and no settings.
  }
}

export const FOLDED_KEYS: readonly string[] = FOLDED
