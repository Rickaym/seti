import { clipBlocks, noticeBlocks, oneLineNodes, type InlineNode, type NoticeBlock } from '@seti/shared'
import { Fragment, useMemo, type ReactNode } from 'react'
import { INLINE_LINK } from '@/components/references/reference-context'
import { cn } from '@/lib/utils'

/** The most a notice renders; its clamp shows far less, so long text costs nothing more. */
const SHOWN_MAX = 600

const CODE = 'rounded-sm bg-muted px-1 font-mono text-xs break-all'

function Link({ node, id }: { node: Extract<InlineNode, { type: 'link' }>; id: string }) {
  const children = inline(node.children, false, `${id}.`)
  if (node.href === null) {
    return <span>{children}</span>
  }
  return (
    <a
      href={node.href}
      target="_blank"
      rel="noopener noreferrer"
      className={INLINE_LINK}
      onClick={(event) => {
        event.stopPropagation()
      }}
    >
      {children}
    </a>
  )
}

function inline(nodes: readonly InlineNode[], links: boolean, key = ''): ReactNode[] {
  return nodes.map((node, index) => {
    const id = `${key}${String(index)}`
    switch (node.type) {
      case 'text':
        return <Fragment key={id}>{node.text}</Fragment>
      case 'break':
        return <br key={id} />
      case 'code':
        return (
          <code key={id} className={CODE}>
            {node.text}
          </code>
        )
      case 'strong':
        return (
          <strong key={id} className="font-semibold">
            {inline(node.children, links, `${id}.`)}
          </strong>
        )
      case 'em':
        return <em key={id}>{inline(node.children, links, `${id}.`)}</em>
      case 'del':
        return <del key={id}>{inline(node.children, links, `${id}.`)}</del>
      case 'link':
        return links ? (
          <Link key={id} node={node} id={id} />
        ) : (
          <span key={id}>{inline(node.children, false, `${id}.`)}</span>
        )
    }
  })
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
    const items = block.items.map((item, index) => <li key={index}>{inline(item, true)}</li>)
    return block.start === null ? (
      <ul className="list-disc pl-4">{items}</ul>
    ) : (
      <ol className="list-decimal pl-4" start={block.start}>
        {items}
      </ol>
    )
  }
  return <p className={cn(block.type === 'heading' && 'font-semibold')}>{inline(block.children, true)}</p>
}

interface Props {
  text: string
  /** On one line, as a phone's bar shows it: blocks run together and nothing is a link. */
  oneLine?: boolean
}

/**
 * A notice's text with its Markdown drawn: bold, italics, code, links that open in a new tab,
 * short lists and line breaks. Nothing in the text becomes markup; it is cut by what it shows.
 */
export function NoticeMarkdown({ text, oneLine = false }: Props) {
  const blocks = useMemo(() => clipBlocks(noticeBlocks(text), SHOWN_MAX), [text])
  if (oneLine) {
    return <span data-notice-markdown>{inline(oneLineNodes(blocks), false)}</span>
  }
  return (
    <div data-notice-markdown className="space-y-1">
      {blocks.map((block, index) => (
        <Block key={index} block={block} />
      ))}
    </div>
  )
}
