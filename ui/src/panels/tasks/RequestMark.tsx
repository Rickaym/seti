import { StatusGlyph } from '@/components/StatusGlyph'

/** A request's mark, the needs-you diamond, named by `label`, else left to the title beside it. */
export function RequestMark({ label = null }: { label?: string | null }) {
  return <StatusGlyph state="blocked" size="count" label={label} className="mt-[3px]" />
}
