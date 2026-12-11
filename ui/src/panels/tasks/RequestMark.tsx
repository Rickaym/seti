import type { ReactElement } from 'react'
import { StatusGlyph } from '@/components/StatusGlyph'
import { useCalmLayout } from '@/components/theme/layout'

/**
 * A request's mark: its icon in classic, the needs-you diamond in the Calm layout, named by
 * `label` where the icon was, else left to the title beside it.
 */
export function RequestMark({ label = null, children }: { label?: string | null; children: ReactElement }) {
  const [calm] = useCalmLayout()
  return calm ? <StatusGlyph state="blocked" size="count" label={label} className="mt-[3px]" /> : children
}
