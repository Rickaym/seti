import type { AccessKind } from '@seti/shared'
import { Blocks, BookOpen, Cloud, Network, Puzzle, SquareTerminal, type LucideIcon } from 'lucide-react'
import type { SettingsPageKey } from '@/panels/settings/pages'

/** What a group says with nothing in it: its text and the settings page that adds items, if any. */
interface EmptyNote {
  text: string
  page?: SettingsPageKey
  pageLabel?: string
}

export interface AccessGroup {
  kind: AccessKind
  title: string
  icon: LucideIcon
  hint: string
  /** Null for a group that hides itself when empty. */
  empty: EmptyNote | null
}

export const KIND_ICONS: Record<AccessKind, LucideIcon> = {
  ssh: SquareTerminal,
  nethost: Network,
  aws: Cloud,
  mcp: Blocks,
  pack: BookOpen,
  plugin: Puzzle,
}

export const ACCESS_GROUPS: readonly AccessGroup[] = [
  {
    kind: 'ssh',
    title: 'SSH hosts',
    icon: KIND_ICONS.ssh,
    hint: "Hosts from Settings, SSH, off for every agent unless a host's Default is on or the agent's credential turns it on. Turning a host on also lets ssh pass through its jump hosts.",
    empty: { text: 'No hosts yet; add them in', page: 'ssh', pageLabel: 'Settings, SSH' },
  },
  {
    kind: 'nethost',
    title: 'Network hosts',
    icon: KIND_ICONS.nethost,
    hint: "Hosts from Settings, Network hosts, reached over TCP or UDP by name and port; off for every agent unless a host's Default is on or the agent's credential turns it on.",
    empty: { text: 'No network hosts yet; add them in', page: 'network-hosts', pageLabel: 'Settings, Network hosts' },
  },
  {
    kind: 'aws',
    title: 'AWS',
    icon: KIND_ICONS.aws,
    hint: "Short-lived keys for the role in the agent's credential. Picking a credential with a role turns it on. Unsandboxed agents use this machine's own AWS instead.",
    empty: null,
  },
  {
    kind: 'mcp',
    title: 'MCP servers',
    icon: KIND_ICONS.mcp,
    hint: "Servers the agent's sessions load; each is on by default unless Settings, MCP servers turns it off.",
    empty: { text: 'No MCP servers yet; add them in', page: 'mcp', pageLabel: 'Settings, MCP servers' },
  },
  {
    kind: 'pack',
    title: 'Context packs',
    icon: KIND_ICONS.pack,
    hint: "Reference material in the agent's prompt; a pack's Default under Context links it to every agent. Roles are picked under Role in the agent's settings.",
    empty: { text: 'No context packs yet.' },
  },
  {
    kind: 'plugin',
    title: 'Plugins',
    icon: KIND_ICONS.plugin,
    hint: "Seti plugins loaded into the agent's sessions; their Default is in Settings, Plugins.",
    empty: { text: 'No Seti plugins yet; add them in', page: 'plugins', pageLabel: 'Settings, Plugins' },
  },
]
