import type { ModSkyStar } from '@seti/mod-api'
import { useId } from 'react'
import { clock, type Plot, type Sky, sunColor } from './model'
import { type MoonState, moonLitPath } from './moon'

const MOON_RADIUS = 4
const SUN_RADIUS = 3.5
const LABEL_MIN_WIDTH = 480
const LABEL_WIDTH = 44

const clamp = (value: number) => Math.max(0, Math.min(1, value))

interface SceneryProps {
  sky: Sky
  plot: Plot
  offset: number
  sun: number
  stars: readonly ModSkyStar[]
  veil: number
}

/** Stars, the horizon with hour ticks and the sun's path, faded out at both ends. */
export function Scenery({ sky, plot, offset, sun, stars, veil }: SceneryProps) {
  const pastId = useId()
  const poolId = useId()
  const { width, height, x, y, horizon } = plot
  const points = sky.path.map((sample) => `${x(sample.offset).toFixed(1)},${y(sample.altitude).toFixed(1)}`).join(' ')
  const now = x(offset)
  const labels = [
    { at: sky.day.sunrise, anchor: 'end', shift: -5 },
    { at: sky.day.sunset, anchor: 'start', shift: 5 },
  ] as const
  const labelled = labels.flatMap(({ at, anchor, shift }) => {
    const left = at === null ? 0 : x((at - sky.start) / (sky.end - sky.start)) + shift
    const clear =
      shift < 0 ? now < left - LABEL_WIDTH - 8 || now > left + 8 : now < left - 8 || now > left + LABEL_WIDTH + 8
    return at !== null && clear && width >= LABEL_MIN_WIDTH ? [{ at, anchor, left }] : []
  })
  const color = sunColor(sun, veil)
  return (
    <svg aria-hidden className="absolute inset-0" width={width} height={height}>
      <defs>
        <radialGradient id={poolId}>
          <stop offset="0%" style={{ stopColor: color, stopOpacity: 0.3 }} />
          <stop offset="100%" style={{ stopColor: color, stopOpacity: 0 }} />
        </radialGradient>
        <clipPath id={pastId}>
          <rect width={now} height={height} />
        </clipPath>
      </defs>
      <ellipse
        cx={now}
        cy={y(sun)}
        rx={72}
        ry={36}
        fill={`url(#${poolId})`}
        opacity={clamp((sun + 4) / 10) * (1 - veil * 0.8)}
      />
      <g fill="var(--daylight-star)">
        {stars.map((star) => (
          <circle key={star.x} cx={star.x} cy={star.y} r={0.45 + 0.45 * star.weight} opacity={star.opacity} />
        ))}
      </g>
      <g stroke="var(--daylight-line)" shapeRendering="crispEdges">
        <line x2={width} y1={horizon} y2={horizon} />
        {sky.hours.map(({ hour, offset: at }) => (
          <line
            key={hour}
            x1={Math.round(x(at)) + 0.5}
            x2={Math.round(x(at)) + 0.5}
            y1={horizon}
            y2={horizon + (hour % 6 === 0 ? 4 : 2)}
          />
        ))}
      </g>
      <polyline points={points} fill="none" stroke="var(--daylight-path)" strokeDasharray="1.5 3" />
      <polyline
        points={points}
        fill="none"
        stroke="var(--daylight-path-past)"
        strokeWidth={1.25}
        clipPath={`url(#${pastId})`}
      />
      {labelled.map(({ at, anchor, left }) => (
        <text key={anchor} x={left} y={horizon + 12} textAnchor={anchor} className="fill-muted-foreground text-meta">
          {clock(at)}
        </text>
      ))}
    </svg>
  )
}

interface BodiesProps {
  plot: Plot
  offset: number
  sun: number
  moon: MoonState
  southern: boolean
  veil: number
}

/** The sun and moon where they stand now, drawn over the fade so they stay clear at midnight. */
export function Bodies({ plot, offset, sun, moon, southern, veil }: BodiesProps) {
  const glowId = useId()
  const { width, height, x, y } = plot
  const color = sunColor(sun, veil)
  const up = clamp((sun + 1) / 4)
  const at = x(offset).toFixed(1)
  return (
    <svg aria-hidden className="pointer-events-none absolute inset-0 overflow-visible" width={width} height={height}>
      <defs>
        <radialGradient id={glowId}>
          <stop offset="0%" style={{ stopColor: color, stopOpacity: 0.75 }} />
          <stop offset="30%" style={{ stopColor: color, stopOpacity: 0.28 }} />
          <stop offset="100%" style={{ stopColor: color, stopOpacity: 0 }} />
        </radialGradient>
      </defs>
      {moon.altitude > 0 && (
        <g
          transform={`translate(${at} ${y(moon.altitude).toFixed(1)})${southern ? ' scale(-1 1)' : ''}`}
          opacity={(sun > 0 ? 0.6 : 1) * (1 - veil * 0.55)}
        >
          <circle
            r={MOON_RADIUS}
            className="fill-(--daylight-moon-shade) stroke-(--daylight-moon-rim)"
            strokeWidth={0.75}
          />
          <path d={moonLitPath(moon.phase, MOON_RADIUS)} fill="var(--daylight-moon)" />
        </g>
      )}
      <g transform={`translate(${at} ${y(sun).toFixed(1)})`}>
        {up > 0 && <circle r={14} fill={`url(#${glowId})`} opacity={up * (1 - veil * 0.8)} />}
        {up > 0 ? (
          <circle r={SUN_RADIUS} style={{ fill: color }} />
        ) : (
          <circle r={SUN_RADIUS - 0.5} fill="none" stroke="var(--daylight-path-past)" strokeWidth={1} />
        )}
      </g>
    </svg>
  )
}
