import { Fragment, useEffect, useId, useState, type CSSProperties } from 'react'
import { decodeTimeline, PHRASE, TOKENS, type Decode } from '@/lib/wordmark'

/** Where a capital sits in the SETI logo, relative to where it sits in the spelled-out phrase. */
const logoOffset = (letter: number, at: number): CSSProperties =>
  ({ '--from': `calc(${String(letter)} * (1ch + 0.3em) - ${String(at)} * (1ch + 0.06em))` }) as CSSProperties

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
            <span className="wordmark-cap font-semibold" style={logoOffset(token.letter, token.at)}>
              {token.capital}
            </span>
            {decodeTimeline(token.tail, token.at).map((decode) => (
              <DecodingChar key={decode.lockAt} decode={decode} />
            ))}
          </span>
        )}
      </Fragment>
    ))}
  </span>
)

/** The SETI logo; hovering or keyboard focus decodes it into the phrase it stands for. */
export function Wordmark() {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const open = hovered || focused
  const phraseId = useId()

  useEffect(() => {
    if (!open) {
      return undefined
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHovered(false)
        setFocused(false)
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
