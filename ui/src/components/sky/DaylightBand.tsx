import type { ModSkyLayerProps } from '@seti/mod-api'
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { usePrefersReducedMotion } from '@/hooks/useMedia'
import { Bodies, Scenery } from './Scenery'
import {
  clock,
  type Plot,
  type PlotInset,
  plotOf,
  type Sky,
  skyGradient,
  sunAlong,
  sunText,
  visibleStars,
} from './model'
import { moonState } from './moon'
import { useSkyReading } from './reading-context'
import { sunAltitude } from './solar'

const FADE = 'linear-gradient(to right, transparent, black 40px, black calc(100% - 40px), transparent)'

interface Size {
  width: number
  height: number
}

function useSize(ref: RefObject<HTMLElement | null>): Size {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) {
      return undefined
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
      }
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [ref])
  return size
}

/** The band's plot at its measured size, with the day kept between the insets. */
function useBandPlot(sky: Sky, ref: RefObject<HTMLElement | null>, inset: PlotInset | undefined): Plot {
  const { width, height } = useSize(ref)
  const left = inset?.left ?? 0
  const right = inset?.right ?? 0
  return useMemo(() => plotOf(sky, width, height, { left, right }), [sky, width, height, left, right])
}

interface DaylightBandProps {
  /** Room kept clear of the day's path at each end, for controls laid over the band. */
  inset?: PlotInset | undefined
  /** Runs the sky to both edges without fading it out, as the bar's whole background. */
  bleed?: boolean
}

/** Today's sky from midnight to midnight: the sun's arc, the moon, the sky mod's layer and now. */
export function DaylightBand({ inset, bleed = false }: DaylightBandProps) {
  const { now, sky, report, Layer } = useSkyReading()
  const ref = useRef<HTMLDivElement>(null)
  const plot = useBandPlot(sky, ref, inset)
  const { width } = plot
  const { location } = sky
  const offset = (now - sky.start) / (sky.end - sky.start)
  const sun = sunAltitude(now, location)
  const moon = moonState(now, location)
  const reducedMotion = usePrefersReducedMotion()
  const ready = report?.state === 'ready' ? report : null
  const stars = useMemo(() => visibleStars(sky, plot, ready?.clearness ?? null), [sky, plot, ready])
  const layer = useMemo<ModSkyLayerProps | null>(() => {
    if (ready === null || plot.width === 0) {
      return null
    }
    const day = { start: sky.start, end: sky.end, now, location: { lat: location.lat, lon: location.lon } }
    return { day, plot, ...sunAlong(sky), noon: sky.noon, stars, reducedMotion }
  }, [ready, plot, sky, now, location, stars, reducedMotion])
  const veil = ready === null ? 0 : ready.veiling(offset)
  const words = ready?.words ?? null
  const label = [`Daylight, ${clock(now)}`, sunText(sky.day), ...(words === null ? [] : [words])].join('. ')

  return (
    <div
      ref={ref}
      role="img"
      aria-label={label}
      data-weather={report?.state ?? 'absent'}
      className="relative min-w-0 flex-1 self-stretch select-none"
    >
      <div className="absolute inset-0 overflow-hidden" style={bleed ? undefined : { maskImage: FADE }}>
        <div className="absolute inset-0" style={{ backgroundImage: skyGradient(sky.day.stops, plot) }} />
        <div
          className="absolute inset-x-0 top-0 bg-linear-to-b from-(--daylight-zenith) to-(--daylight-haze)"
          style={{ height: plot.horizon }}
        />
        <div
          className="absolute inset-x-0 bottom-0 bg-linear-to-b from-(--daylight-ground-near) to-(--daylight-ground-far)"
          style={{ top: plot.horizon }}
        />
        {width > 0 && <Scenery sky={sky} plot={plot} offset={offset} sun={sun} stars={stars} veil={veil} />}
        {layer !== null && Layer !== null && (
          <ErrorBoundary name="Sky" kind="item">
            <Layer {...layer} />
          </ErrorBoundary>
        )}
      </div>
      {width > 0 && (
        <Bodies plot={plot} offset={offset} sun={sun} moon={moon} southern={location.lat < 0} veil={veil} />
      )}
    </div>
  )
}
