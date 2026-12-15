import { Fragment, type ReactNode } from 'react'
import { INLINE_LINK } from '@/components/references/reference-context'
import type { Piece, ShownNode } from './shown-nodes'

const CODE = 'rounded-sm bg-muted px-1 font-mono text-xs break-all'
const MATCH = 'bg-transparent font-semibold text-primary'

function drawPieces(pieces: readonly Piece[], key: string): ReactNode[] {
  return pieces.map((piece, index) =>
    piece.hit ? (
      <mark key={`${key}m${String(index)}`} className={MATCH}>
        {piece.text}
      </mark>
    ) : (
      <Fragment key={`${key}m${String(index)}`}>{piece.text}</Fragment>
    ),
  )
}

function Link({ node, id }: { node: Extract<ShownNode, { type: 'link' }>; id: string }) {
  const children = drawInline(node.children, false, `${id}.`)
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

function drawInline(nodes: readonly ShownNode[], links: boolean, key = ''): ReactNode[] {
  return nodes.map((node, index) => {
    const id = `${key}${String(index)}`
    switch (node.type) {
      case 'text':
        return <Fragment key={id}>{drawPieces(node.pieces, id)}</Fragment>
      case 'break':
        return <br key={id} />
      case 'code':
        return (
          <code key={id} className={CODE}>
            {drawPieces(node.pieces, id)}
          </code>
        )
      case 'strong':
        return (
          <strong key={id} className="font-semibold">
            {drawInline(node.children, links, `${id}.`)}
          </strong>
        )
      case 'em':
        return <em key={id}>{drawInline(node.children, links, `${id}.`)}</em>
      case 'del':
        return <del key={id}>{drawInline(node.children, links, `${id}.`)}</del>
      case 'link':
        return links ? (
          <Link key={id} node={node} id={id} />
        ) : (
          <span key={id}>{drawInline(node.children, false, `${id}.`)}</span>
        )
    }
  })
}

/** Draws shown nodes; links are anchors only where `links` allows, as outside a button. */
export function ShownInline({ nodes, links }: { nodes: readonly ShownNode[]; links: boolean }) {
  return <>{drawInline(nodes, links)}</>
}
