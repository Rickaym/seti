import type { NoticeBlock } from '@seti/shared'
import { ShownInline } from '@/components/markdown-text/ShownInline'
import { bodyBlocks } from '@/components/markdown-text/parsed'
import { shownNodes } from '@/components/markdown-text/shown-nodes'
import { cn } from '@/lib/utils'

function Block({ block }: { block: NoticeBlock }) {
  if (block.type === 'code') {
    return (
      <pre className="overflow-x-auto rounded-md bg-muted px-2 py-1 font-mono text-xs whitespace-pre">{block.text}</pre>
    )
  }
  if (block.type === 'list') {
    const items = block.items.map((item, index) => (
      <li key={index}>
        <ShownInline nodes={shownNodes(item)} links={false} />
      </li>
    ))
    return block.start === null ? (
      <ul className="list-disc pl-5">{items}</ul>
    ) : (
      <ol className="list-decimal pl-5" start={block.start}>
        {items}
      </ol>
    )
  }
  return (
    <p className={cn(block.type === 'heading' && 'font-semibold')}>
      <ShownInline nodes={shownNodes(block.children)} links={false} />
    </p>
  )
}

/**
 * A card's text as people read it: paragraphs, lists, bold and italics, and never a link, an
 * image or HTML, whatever the agent wrote. `max` caps how much shows.
 */
export function DeskText({ text, max = 1200 }: { text: string; max?: number }) {
  return (
    <div data-desk-text className="space-y-1.5 text-prose leading-relaxed text-foreground dense:text-ui">
      {bodyBlocks(text, max).map((block, index) => (
        <Block key={index} block={block} />
      ))}
    </div>
  )
}
