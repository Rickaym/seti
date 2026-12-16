import type { NoticeBlock } from '@seti/shared'
import { useMemo } from 'react'
import { cn } from '@/lib/utils'
import { ShownInline } from './ShownInline'
import { bodyBlocks, lineNodes } from './parsed'
import { shownNodes, shownText, wordRanges } from './shown-nodes'

interface LineProps {
  /** Text written by an agent, the EA, a mod or a service; never the user's own words or code. */
  text: string
  /** Links as anchors; leave off inside a button or a link, where an anchor cannot sit. */
  links?: boolean
  /** Words to mark as search matches, in the order they appear. */
  marks?: readonly string[]
  /** The most shown characters before an ellipsis; the surface's own clamp still applies. */
  max?: number
  className?: string
}

/**
 * Agent text on one line: bold, italics, code and strikethrough drawn, block marks such as
 * headings and list dashes dropped so it reads as a sentence, cut by what it shows.
 */
export function MarkdownLine({ text, links = false, marks, max, className }: LineProps) {
  const nodes = lineNodes(text, max)
  const markKey = marks?.join('\n') ?? ''
  const shown = useMemo(
    () => shownNodes(nodes, markKey === '' ? [] : wordRanges(shownText(nodes), markKey.split('\n'))),
    [nodes, markKey],
  )
  return (
    <span data-markdown-text="line" className={className}>
      <ShownInline nodes={shown} links={links} />
    </span>
  )
}

function Block({ block }: { block: NoticeBlock }) {
  if (block.type === 'code') {
    return (
      <pre className="max-h-16 overflow-hidden rounded-md bg-muted px-2 py-1 font-mono text-xs whitespace-pre">
        {block.text}
      </pre>
    )
  }
  if (block.type === 'list') {
    const items = block.items.map((item, index) => (
      <li key={index}>
        <ShownInline nodes={shownNodes(item)} links />
      </li>
    ))
    return block.start === null ? (
      <ul className="list-disc pl-4">{items}</ul>
    ) : (
      <ol className="list-decimal pl-4" start={block.start}>
        {items}
      </ol>
    )
  }
  return (
    <p className={cn(block.type === 'heading' && 'font-semibold')}>
      <ShownInline nodes={shownNodes(block.children)} links />
    </p>
  )
}

/**
 * Agent text as a short body, as notices show it: paragraphs, bold lines for headings, short
 * lists, a small clipped code block, and links that open in a new tab; `max` shown characters.
 */
export function MarkdownBody({ text, max, className }: { text: string; max?: number; className?: string }) {
  return (
    <div data-markdown-text="body" className={cn('space-y-1', className)}>
      {bodyBlocks(text, max).map((block, index) => (
        <Block key={index} block={block} />
      ))}
    </div>
  )
}
