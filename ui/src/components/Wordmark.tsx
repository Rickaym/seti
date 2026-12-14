import { Fragment, useEffect, useEffectEvent, useId, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { prefersReducedMotion } from '@/lib/motion'
import { decodeTimeline, PHRASE, TOKENS, type Decode } from '@/lib/wordmark'

const ms = (value: number) => `${String(value)}ms`

/** A tail letter with its noise marks, each timed by CSS so the decode runs off the main thread. */
function DecodingChar({ decode }: { decode: Decode }) {
  const timing = { '--noise-at': ms(decode.noiseAt), '--lock-at': ms(decode.lockAt) } as CSSProperties
  return (
    <span className="wordmark-char" style={timing}>
      <span className="wordmark-letter">{decode.char}</span>
      <span className="wordmark-noise">
        {decode.steps.map((step) => (
          <span
            key={step.start}
            className="wordmark-mark"
            data-mark={step.mark}
            style={{ '--start': ms(step.start), '--span': ms(step.end - step.start) } as CSSProperties}
          />
        ))}
      </span>
    </span>
  )
}

/** The spelled-out phrase, built once: opening the logo starts its CSS animations. */
const PHRASE_TEXT = (
  <span className="wordmark-text text-sm tracking-[0.06em]">
    {TOKENS.map((token, index) => (
      <Fragment key={token.kind === 'word' ? token.capital : token.text}>
        {index > 0 && ' '}
        {token.kind === 'link' ? (
          <span className="wordmark-link">{token.text}</span>
        ) : (
          <span>
            <span className="wordmark-cap font-semibold">{token.capital}</span>
            {decodeTimeline(token.tail, token.at).map((decode) => (
              <DecodingChar key={decode.lockAt} decode={decode} />
            ))}
          </span>
        )}
      </Fragment>
    ))}
  </span>
)

/** Rests each capital of the phrase on its letter of the SETI logo, as measured in the page. */
function placeCapitals(logo: Element, capitals: NodeListOf<HTMLElement>) {
  const letters = logo.firstChild
  if (!(letters instanceof Text)) {
    return
  }
  const range = document.createRange()
  capitals.forEach((capital, index) => {
    range.setStart(letters, index)
    range.setEnd(letters, index + 1)
    const shift = new DOMMatrixReadOnly(getComputedStyle(capital).transform).m41
    const from = range.getBoundingClientRect().left - (capital.getBoundingClientRect().left - shift)
    capital.style.setProperty('--from', `${String(from)}px`)
  })
}

/** The phrase's font is proportional, so each capital's rest is measured, and again on any resize. */
function useCapitalsOnLogo(root: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const logo = root.current?.querySelector('.wordmark-logo') ?? null
    const text = root.current?.querySelector('.wordmark-text') ?? null
    if (root.current === null || logo === null || text === null) {
      return undefined
    }
    const capitals = root.current.querySelectorAll<HTMLElement>('.wordmark-cap')
    const sizes = new ResizeObserver(() => {
      placeCapitals(logo, capitals)
    })
    sizes.observe(logo)
    sizes.observe(text)
    return () => {
      sizes.disconnect()
    }
  }, [root])
}

/** How long the decoded letters take to fade as the logo closes. */
const FOLD_MS = 80

/**
 * Fades what the decode shows from where it stands, holding the noise marks under their fading
 * noise. Closing removes the CSS animations, which would drop each one to nothing at once.
 */
function fadeShown(root: HTMLElement): Animation[] {
  const parts = root.querySelectorAll('.wordmark-letter, .wordmark-noise, .wordmark-mark, .wordmark-link')
  const shown = [...parts].map((element) => [element, Number(getComputedStyle(element).opacity)] as const)
  return shown.flatMap(([element, opacity]) => {
    if (opacity === 0) {
      return []
    }
    const to = element.classList.contains('wordmark-mark') ? opacity : 0
    return [element.animate([{ opacity }, { opacity: to }], { duration: FOLD_MS, easing: 'ease-out' })]
  })
}

/** Hover and keyboard focus, either of which opens the logo, with the fade as it closes. */
function useOpen() {
  const [hovered, setHoveredNow] = useState(false)
  const [focused, setFocusedNow] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const fades = useRef<Animation[]>([])
  const open = hovered || focused
  const turn = (next: { hovered: boolean; focused: boolean }) => {
    const opening = next.hovered || next.focused
    if (open && !opening && root.current !== null && !prefersReducedMotion()) {
      fades.current = fadeShown(root.current)
    } else if (!open && opening) {
      fades.current.forEach((fade) => {
        fade.cancel()
      })
      fades.current = []
    }
    setHoveredNow(next.hovered)
    setFocusedNow(next.focused)
  }
  return {
    open,
    root,
    setHovered: (value: boolean) => {
      turn({ hovered: value, focused })
    },
    setFocused: (value: boolean) => {
      turn({ hovered, focused: value })
    },
    close: () => {
      turn({ hovered: false, focused: false })
    },
  }
}

/** The SETI logo; hovering or keyboard focus decodes it into the phrase it stands for. */
export function Wordmark() {
  const { open, root, setHovered, setFocused, close } = useOpen()
  useCapitalsOnLogo(root)
  const phraseId = useId()
  const onEscape = useEffectEvent(close)

  useEffect(() => {
    if (!open) {
      return undefined
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onEscape()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  /* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex --
     The logo takes focus so the keyboard reveals what SETI stands for, as hover does. */
  return (
    <div
      ref={root}
      data-slot="app-logo"
      data-open={open}
      role="img"
      aria-label="SETI"
      aria-describedby={phraseId}
      tabIndex={0}
      className="wordmark relative z-10 flex shrink-0 items-center self-stretch outline-none"
      onPointerEnter={(event) => {
        if (event.pointerType !== 'touch') {
          setHovered(true)
        }
      }}
      onPointerLeave={() => {
        setHovered(false)
      }}
      onFocus={(event) => {
        setFocused(event.currentTarget.matches(':focus-visible'))
      }}
      onBlur={() => {
        setFocused(false)
      }}
    >
      <span id={phraseId} hidden>
        {PHRASE}
      </span>
      <span className="wordmark-logo text-sm font-semibold tracking-[0.3em]">SETI</span>
      <span aria-hidden className="wordmark-panel">
        <span className="wordmark-backdrop" />
        {PHRASE_TEXT}
      </span>
    </div>
  )
  /* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex --
     Only the logo above. */
}
