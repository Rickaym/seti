import type { ServiceIconKey, StoredRuntime } from '@seti/shared'
import { Asterisk, Gem, TerminalSquare, type LucideIcon } from 'lucide-react'
import { ServiceIcon } from '@/components/service-icon/ServiceIcon'

/** Each runtime's provider mark where Seti ships one, else a plain icon. */
const RUNTIME_ICONS: Record<StoredRuntime, { mark: ServiceIconKey | null; fallback: LucideIcon }> = {
  claude: { mark: 'claude', fallback: Asterisk },
  codex: { mark: null, fallback: TerminalSquare },
  gemini: { mark: 'google', fallback: Gem },
}

/** A runtime's icon in the text colour, as connectors show their services. */
export function RuntimeIcon({ runtime, className }: { runtime: StoredRuntime; className: string }) {
  const { mark, fallback } = RUNTIME_ICONS[runtime]
  return <ServiceIcon icon={mark} fallback={fallback} className={className} />
}
