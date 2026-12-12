import { hexOf } from '@seti/shared'
import { readTokens } from '@/lib/theme-tokens'

export type MarkTool = 'pin' | 'box' | 'pen'

export interface Point {
  x: number
  y: number
}

/** A mark on an image, in the image's own pixels. */
export type Mark =
  { kind: 'pin'; at: Point } | { kind: 'box'; from: Point; to: Point } | { kind: 'pen'; points: readonly Point[] }

type PinMark = Extract<Mark, { kind: 'pin' }>

/** The mark colour and the colour that reads on it, as `#rrggbb` for a canvas. */
export interface MarkInk {
  mark: string
  halo: string
}

/** The theme's fault colour with its foreground as a halo, so marks show on any screenshot. */
export function readMarkInk(): MarkInk | null {
  const tokens = readTokens(['--destructive', '--destructive-foreground'] as const)
  if (tokens === null) {
    return null
  }
  return { mark: hexOf(tokens['--destructive']), halo: hexOf(tokens['--destructive-foreground']) }
}

/** Two screen pixels in image pixels, so marks look the same size on screen whatever the image. */
export const markUnit = (natural: number, shown: number) => 2 * Math.max(1, natural / Math.max(1, shown))

export function startMark(tool: MarkTool, at: Point): Mark {
  if (tool === 'pin') {
    return { kind: 'pin', at }
  }
  return tool === 'box' ? { kind: 'box', from: at, to: at } : { kind: 'pen', points: [at] }
}

export function extendMark(mark: Mark, to: Point): Mark {
  if (mark.kind === 'pin') {
    return { kind: 'pin', at: to }
  }
  return mark.kind === 'box' ? { ...mark, to } : { kind: 'pen', points: [...mark.points, to] }
}

/** The mark as it is kept, or null for a box or stroke too small to mean anything. */
export function finishMark(mark: Mark, unit: number): Mark | null {
  if (mark.kind === 'box') {
    const small = Math.abs(mark.to.x - mark.from.x) < unit * 2 || Math.abs(mark.to.y - mark.from.y) < unit * 2
    return small ? null : mark
  }
  return mark.kind === 'pen' && mark.points.length < 2 ? null : mark
}

/** Each pin's number, counted from 1 in the order the pins were placed. */
export function pinNumbers(marks: readonly Mark[]): Map<PinMark, number> {
  const numbers = new Map<PinMark, number>()
  for (const mark of marks) {
    if (mark.kind === 'pin') {
      numbers.set(mark, numbers.size + 1)
    }
  }
  return numbers
}

/** The name of the marked-up copy: the same stem as a PNG. */
export function markedName(name: string): string {
  const dot = name.lastIndexOf('.')
  return `${dot > 0 ? name.slice(0, dot) : name}.png`
}

/** The mark colours and the width of one stroke unit in image pixels. */
export interface Style {
  ink: MarkInk
  unit: number
}

function strokeTwice(ctx: CanvasRenderingContext2D, { ink, unit }: Style, path: () => void) {
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  for (const [colour, width] of [
    [ink.halo, unit * 2.5],
    [ink.mark, unit * 1.5],
  ] as const) {
    ctx.beginPath()
    path()
    ctx.strokeStyle = colour
    ctx.lineWidth = width
    ctx.stroke()
  }
}

function drawPin(ctx: CanvasRenderingContext2D, at: Point, n: number, { ink, unit }: Style) {
  const radius = unit * 6
  ctx.beginPath()
  ctx.arc(at.x, at.y, radius + unit, 0, Math.PI * 2)
  ctx.fillStyle = ink.halo
  ctx.fill()
  ctx.beginPath()
  ctx.arc(at.x, at.y, radius, 0, Math.PI * 2)
  ctx.fillStyle = ink.mark
  ctx.fill()
  ctx.fillStyle = ink.halo
  ctx.font = `bold ${String(Math.round(radius * 1.2))}px sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(String(n), at.x, at.y + unit * 0.4)
}

function drawStroke(ctx: CanvasRenderingContext2D, mark: Mark, style: Style) {
  if (mark.kind === 'box') {
    const { from, to } = mark
    strokeTwice(ctx, style, () => {
      ctx.rect(Math.min(from.x, to.x), Math.min(from.y, to.y), Math.abs(to.x - from.x), Math.abs(to.y - from.y))
    })
  } else if (mark.kind === 'pen') {
    strokeTwice(ctx, style, () => {
      mark.points.forEach((point, i) => {
        if (i === 0) {
          ctx.moveTo(point.x, point.y)
        } else {
          ctx.lineTo(point.x, point.y)
        }
      })
    })
  }
}

/** Draws the image at its own size and the marks over it, pins last so strokes never hide them. */
export function paintMarkup(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource & { naturalWidth: number; naturalHeight: number },
  marks: readonly Mark[],
  style: Style,
): void {
  const { naturalWidth: width, naturalHeight: height } = image
  ctx.clearRect(0, 0, width, height)
  ctx.drawImage(image, 0, 0, width, height)
  for (const mark of marks) {
    drawStroke(ctx, mark, style)
  }
  for (const [pin, n] of pinNumbers(marks)) {
    drawPin(ctx, pin.at, n, style)
  }
}

/** The canvas as a PNG at its own resolution. */
export async function canvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) {
        reject(new Error('The browser could not save the marked-up image'))
      } else {
        resolve(blob)
      }
    }, 'image/png')
  })
}
