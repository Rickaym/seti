import { memoryShort, type DiskHealth, type DiskLevel } from '@seti/shared'
import { useConnection } from '@/components/status-bar/connection'
import {
  apiTone,
  backupTone,
  channelsTone,
  diskTone,
  mcpTone,
  pushTone,
  resourcesTone,
  sandboxTone,
  type StatusTone,
} from '@/components/status-bar/tone'
import { useResourceSummary } from '@/hooks/useResources'
import { useCapabilitySummary, useChannelsSummary } from '@/hooks/useSummaries'
import { useSystem } from '@/hooks/useSystem'

/** A disk under Seti's floor warns even when no disk is nearly full by its share. */
const shownLevel = (disk: DiskHealth): DiskLevel => (disk.level === 'ok' && disk.floor.under ? 'warning' : disk.level)

/** The tone of each health item by its key, as the bar colours it. */
export function useHealthToneMap(): Readonly<Record<string, StatusTone>> {
  const connection = useConnection().state
  const resources = useResourceSummary().data
  const mcp = useCapabilitySummary().data
  const channels = useChannelsSummary().data
  const system = useSystem().data
  return {
    resources: resources ? resourcesTone(resources) : 'default',
    mcp: mcp ? mcpTone(mcp) : 'default',
    channels: channels ? channelsTone(channels) : 'default',
    api: apiTone(connection),
    sandbox: system?.sandbox ? sandboxTone(system.sandbox.enabled, system.canary) : 'default',
    disk: system ? diskTone(shownLevel(system.disk)) : 'default',
    memory: system?.memory !== undefined && memoryShort(system.memory) ? 'warning' : 'default',
    push: system ? pushTone(system.push) : 'default',
    backup: system ? backupTone(system.backup) : 'default',
  }
}

/** Whether a tone asks for a look: a warning or a failure, never a quiet or plain state. */
export const flaggedTone = (tone: StatusTone | undefined): boolean =>
  tone === 'warning' || tone === 'critical' || tone === 'danger'
