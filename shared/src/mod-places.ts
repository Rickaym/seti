/** Every place a manifest may put a view; AVAILABLE_VIEW_PLACES says which Seti can place now. */
export const VIEW_PLACES = [
  'agentTab',
  'agentDock',
  'sidePanel',
  'section',
  'agentsLayout',
  'about',
  'navBottom',
  'sidebarCard',
] as const

/** Views have a registry only where Seti can place them now. */
export const AVAILABLE_VIEW_PLACES: ReadonlySet<string> = new Set([
  'section',
  'about',
  'navBottom',
  'agentsLayout',
  'agentDock',
  'sidebarCard',
])

/** Where a third-party mod's sandboxed view can sit: never in Seti's frame or Settings, About. */
export const THIRD_PARTY_VIEW_PLACES: ReadonlySet<string> = new Set(['section', 'agentTab', 'sidePanel'])

/** Where a view shows one agent, so a runtime the view needs decides whether it shows. */
export const AGENT_VIEW_PLACES: readonly string[] = ['agentTab', 'agentDock']

type Issue = [path: string, message: string]

/** Places that act on one agent, so they need a task argument to name it. */
export function agentPlaceIssues(entry: { for: readonly string[]; needs: readonly string[] }): Issue[] {
  const issues: Issue[] = []
  if (entry.needs.length > 0) {
    issues.push(['needs', 'A command that needs a capability takes a task argument'])
  }
  if (entry.for.includes('agentHeader')) {
    issues.push(['for', "A command in an agent's header takes a task argument"])
  }
  if (entry.for.includes('agentMenu')) {
    issues.push(['for', "A command in an agent's menu takes a task argument"])
  }
  return issues
}
