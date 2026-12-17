import { ChevronDown } from 'lucide-react'
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { Button } from '@/components/ui/button'
import { readStored, writeStored } from '@/lib/dismissals'
import { REVEAL_EVENT } from '@/lib/route'
import { cn } from '@/lib/utils'
import { CARD_FRAME, CARD_HEAD } from './card-style'
import { CardTitle } from './card-title'
import { SettingsPageContext } from './json/json-card'

const KEY = 'seti.settings.open:'

/** Whether a folded card is open, kept per browser under its page and title. */
function useFoldOpen(title: string): [boolean, (open: boolean) => void] {
  const key = `${KEY}${useContext(SettingsPageContext) ?? ''}/${title}`
  const [open, setOpenState] = useState(() => readStored(key) === '1')
  const setOpen = useCallback(
    (next: boolean) => {
      setOpenState(next)
      writeStored(key, next ? '1' : '0')
    },
    [key],
  )
  return [open, setOpen]
}

/** Opens when a link, a search or the browser's find lands on the card or anything in it. */
function useReveal(card: RefObject<HTMLElement | null>, body: RefObject<HTMLElement | null>, open: () => void) {
  useEffect(() => {
    const onReveal = (event: Event) => {
      const id = event instanceof CustomEvent && typeof event.detail === 'string' ? event.detail : ''
      const target = id === '' ? null : document.getElementById(id)
      if (target !== null && card.current?.contains(target) === true) {
        open()
      }
    }
    const node = body.current
    window.addEventListener(REVEAL_EVENT, onReveal)
    node?.addEventListener('beforematch', open)
    return () => {
      window.removeEventListener(REVEAL_EVENT, onReveal)
      node?.removeEventListener('beforematch', open)
    }
  }, [card, body, open])
}

/** A settings card that starts folded to its header, with Show; its content stays findable. */
export function FoldedCard({
  id,
  title,
  icon,
  actions,
  children,
}: {
  id?: string | undefined
  title: string
  icon?: ReactNode
  actions?: ReactNode
  children: ReactNode
}) {
  const [open, setOpen] = useFoldOpen(title)
  const bodyId = useId()
  const card = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const reveal = useCallback(() => {
    setOpen(true)
  }, [setOpen])
  useReveal(card, body, reveal)
  useLayoutEffect(() => {
    if (open) {
      body.current?.removeAttribute('hidden')
    } else {
      body.current?.setAttribute('hidden', 'until-found')
    }
  }, [open])
  return (
    <section ref={card} id={id} aria-label={title} data-folded={open ? undefined : ''} className={CARD_FRAME}>
      <div className={cn(CARD_HEAD, !open && 'pb-3.5')}>
        <CardTitle title={title} icon={icon} />
        <div className="flex items-center gap-3 max-[48rem]:ml-auto">
          {open && actions}
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={open}
            aria-controls={bodyId}
            aria-label={`${open ? 'Hide' : 'Show'} ${title}`}
            onClick={() => {
              setOpen(!open)
            }}
          >
            <ChevronDown className={open ? 'rotate-180' : undefined} />
            {open ? 'Hide' : 'Show'}
          </Button>
        </div>
      </div>
      <div ref={body} id={bodyId} className={open ? 'border-border border-t-0' : undefined}>
        {children}
      </div>
    </section>
  )
}
