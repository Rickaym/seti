import type { ReactNode } from 'react'
import { CARD_TITLE } from './card-style'

/** A card's title, after the mark of what it is about when it has one, in the text colour. */
export function CardTitle({ title, icon }: { title: string; icon?: ReactNode }) {
  if (icon === undefined) {
    return <h3 className={CARD_TITLE}>{title}</h3>
  }
  return (
    <h3 className={`${CARD_TITLE} flex items-center gap-2`}>
      <span aria-hidden className="flex shrink-0">
        {icon}
      </span>
      {title}
    </h3>
  )
}
