import { describe, expect, it } from 'vitest'
import {
  COLUMN,
  columnAt,
  columnsOf,
  FADE,
  offsetAt,
  presenceAt,
  samplerOf,
  seededRandom,
  type WeatherScene,
} from './scene'
import { previewReport, weatherField } from './weather'

const START = Date.parse('2026-09-27T22:00:00Z')
const END = START + 24 * 3_600_000

function scene(
  condition: Parameters<typeof previewReport>[0],
  altitude: (offset: number) => number,
  day = { left: 0, right: 400 },
): WeatherScene {
  return {
    width: 400,
    height: 48,
    horizon: 32,
    day,
    field: weatherField(previewReport(condition, START + 12 * 3_600_000), START, END),
    altitude,
    darkness: (offset) => Math.max(0, Math.min(1, (-6 - altitude(offset)) / 6)),
    noon: 0.5,
    stars: [],
    reducedMotion: false,
  }
}

describe('columnsOf', () => {
  it('samples one column every few pixels across the band', () => {
    const columns = columnsOf(scene('rain', () => 30))
    expect(columns.count).toBe(400 / COLUMN + 1)
    expect(columns.kind.every((kind) => kind === 'rain')).toBe(true)
    expect(columns.density[0]).toBeGreaterThan(0)
    expect(columns.meteor.every((chance) => chance === 0)).toBe(true)
  })

  it('offers shooting stars only in the dark, clear parts of the band', () => {
    const night = (offset: number) => (offset < 0.5 ? -30 : 20)
    const clear = columnsOf(scene('clear', night))
    expect(clear.meteor[10]).toBe(1)
    expect(clear.meteor[90]).toBe(0)
    expect(clear.night[10]).toBe(1)
    expect(clear.evening[90]).toBe(1)
    expect(columnsOf(scene('cloudy', night)).meteor.every((chance) => chance === 0)).toBe(true)
  })

  it('marks thunder only in storms', () => {
    expect(columnsOf(scene('thunderstorm', () => 10)).thunder.every((level) => level === 1)).toBe(true)
    expect(columnsOf(scene('heavy_rain', () => 10)).thunder.every((level) => level === 0)).toBe(true)
  })

  it('clamps pixel positions to the band', () => {
    const columns = columnsOf(scene('clear', () => 10))
    expect(columnAt(columns, -50)).toBe(0)
    expect(columnAt(columns, 10_000)).toBe(columns.count - 1)
  })
})

describe('the weather along an inset day', () => {
  const inset = { left: 100, right: 340 }

  it("maps a pixel to the day's offset between the path's ends and holds it beyond them", () => {
    const sky = scene('clear', () => 10, inset)
    expect(offsetAt(sky, 100)).toBe(0)
    expect(offsetAt(sky, 220)).toBeCloseTo(0.5)
    expect(offsetAt(sky, 340)).toBe(1)
    expect(offsetAt(sky, 0)).toBe(0)
    expect(offsetAt(sky, 400)).toBe(1)
  })

  it('draws the weather of an hour at that hour on the path', () => {
    const sky = scene('clear', () => 10, inset)
    for (const offset of [0, 0.25, 0.5, 0.75, 1]) {
      const x = inset.left + offset * (inset.right - inset.left)
      expect(offsetAt(sky, x)).toBeCloseTo(offset)
    }
  })

  it("fades the weather out past the path's ends instead of stopping it", () => {
    const sky = scene('rain', () => 10, inset)
    expect(presenceAt(sky, 220)).toBe(1)
    expect(presenceAt(sky, inset.left)).toBe(1)
    expect(presenceAt(sky, inset.left - FADE / 2)).toBeCloseTo(0.5)
    expect(presenceAt(sky, inset.right + FADE / 4)).toBeGreaterThan(0.5)
    expect(presenceAt(sky, inset.left - FADE)).toBe(0)
    expect(presenceAt(sky, 400 + FADE)).toBe(0)
    const columns = columnsOf(sky)
    const at = (x: number) => columns.cover[columnAt(columns, x)] ?? 0
    expect(at(220)).toBeGreaterThan(0.9)
    expect(at(inset.left - 24)).toBeLessThan(at(220))
    expect(at(inset.left - 24)).toBeGreaterThan(0)
    expect(at(0)).toBe(0)
    expect(columns.density[columnAt(columns, 0)]).toBe(0)
  })

  it('keeps the sky colours of the night past the path, held at its ends', () => {
    const night = (offset: number) => (offset < 0.5 ? -30 : 20)
    const columns = columnsOf(scene('clear', night, inset))
    expect(columns.night[0]).toBe(1)
    expect(columns.night[columns.count - 1]).toBe(0)
  })

  it('spreads the weather over the whole band when the day fills it, as on the phone', () => {
    const sky = scene('rain', () => 10)
    expect(offsetAt(sky, 200)).toBeCloseTo(0.5)
    expect(presenceAt(sky, 0)).toBe(1)
    expect(presenceAt(sky, 400)).toBe(1)
  })
})

describe('samplerOf', () => {
  it('draws columns in proportion to their weights', () => {
    const sampler = samplerOf(new Float32Array([0, 1, 0, 3]))
    expect(sampler.total).toBe(4)
    expect(sampler.pick(0.1)).toBe(1)
    expect(sampler.pick(0.3)).toBe(3)
    expect(sampler.pick(0.99)).toBe(3)
  })
})

describe('seededRandom', () => {
  it('repeats its sequence for a seed and stays in [0, 1)', () => {
    const a = seededRandom(7)
    const b = seededRandom(7)
    const values = Array.from({ length: 200 }, () => a())
    expect(values).toEqual(Array.from({ length: 200 }, () => b()))
    expect(values.every((value) => value >= 0 && value < 1)).toBe(true)
  })
})
