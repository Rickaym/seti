import type { ModConfirm } from '@seti/mod-api'
import { useConfirm } from '@/components/ui/confirm-context'

/** The kit's confirm: Seti's own dialog, asked in a mod's words. */
export function useKitConfirm(): (options: ModConfirm) => Promise<boolean> {
  const confirm = useConfirm()
  return async ({ destructive = false, ...options }) =>
    confirm({ ...options, variant: destructive ? 'destructive' : 'default' })
}
