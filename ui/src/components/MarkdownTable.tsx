import { useMemo, type ComponentProps } from 'react'
import type { ExtraProps } from 'react-markdown'
import { CopyButton } from '@/components/CopyButton'
import { tableHtml, tableText, tableTsv } from '@/lib/table-copy'
import { cn } from '@/lib/utils'

/** The table's top right gutter, shown on hover or focus; touch screens always show it. */
const TABLE_COPY = cn(
  'absolute top-0 right-0 bg-background/90',
  'pointer-fine:opacity-0 pointer-fine:group-hover/table:opacity-100',
  'pointer-fine:group-focus-within/table:opacity-100 pointer-fine:data-copied:opacity-100',
)

/** A table that scrolls sideways in its own box, with Copy table in a gutter at its right. */
export function MarkdownTable({ node, ...props }: ComponentProps<'table'> & ExtraProps) {
  const copied = useMemo(() => {
    const text = tableText(node)
    return { tsv: tableTsv(text), html: tableHtml(text) }
  }, [node])
  return (
    <div className="group/table relative w-fit max-w-full pr-7 pointer-coarse:pr-12" data-table-block="">
      <div className="overflow-x-auto">
        <table {...props} className="border-collapse text-xs" />
      </div>
      <CopyButton text={copied.tsv} html={copied.html} label="Copy table" className={TABLE_COPY} />
    </div>
  )
}
