import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import {
  extendMark,
  finishMark,
  markUnit,
  paintMarkup,
  readMarkInk,
  startMark,
  type Mark,
  type MarkInk,
  type MarkTool,
  type Point,
} from '@/lib/markup'

export interface MarkupCanvas {
  /** The image once it decoded; null while it loads or when it cannot. */
  image: HTMLImageElement | null
  failed: boolean
  marks: readonly Mark[]
  tool: MarkTool
  setTool: (tool: MarkTool) => void
  undo: () => void
  clear: () => void
  pointer: {
    onPointerDown: (e: PointerEvent<HTMLCanvasElement>) => void
    onPointerMove: (e: PointerEvent<HTMLCanvasElement>) => void
    onPointerUp: (e: PointerEvent<HTMLCanvasElement>) => void
    onPointerCancel: () => void
  }
}

function useImage(src: string): { image: HTMLImageElement | null; failed: boolean } {
  const [state, setState] = useState<{ image: HTMLImageElement | null; failed: boolean }>({
    image: null,
    failed: false,
  })
  useEffect(() => {
    const image = new Image()
    image.onload = () => {
      setState({ image, failed: false })
    }
    image.onerror = () => {
      setState({ image: null, failed: true })
    }
    image.src = src
    return () => {
      image.onload = null
      image.onerror = null
    }
  }, [src])
  return state
}

/** The point under the pointer in the image's own pixels, whatever size the canvas shows at. */
function pointOf(e: PointerEvent<HTMLCanvasElement>): Point {
  const canvas = e.currentTarget
  const box = canvas.getBoundingClientRect()
  return {
    x: ((e.clientX - box.left) * canvas.width) / Math.max(1, box.width),
    y: ((e.clientY - box.top) * canvas.height) / Math.max(1, box.height),
  }
}

/** Draws the image and its marks at full resolution and turns pointer drags into marks. */
export function useMarkupCanvas(src: string, canvas: RefObject<HTMLCanvasElement | null>): MarkupCanvas {
  const { image, failed } = useImage(src)
  const [ink] = useState<MarkInk | null>(readMarkInk)
  const [marks, setMarks] = useState<readonly Mark[]>([])
  const [tool, setTool] = useState<MarkTool>('pin')
  const draft = useRef<Mark | null>(null)

  const unit = () => markUnit(image?.naturalWidth ?? 0, canvas.current?.getBoundingClientRect().width ?? 0)

  const paint = (shown: readonly Mark[]) => {
    const ctx = canvas.current?.getContext('2d')
    if (ctx !== undefined && ctx !== null && image !== null && ink !== null) {
      paintMarkup(ctx, image, draft.current === null ? shown : [...shown, draft.current], { ink, unit: unit() })
    }
  }

  useEffect(() => {
    paint(marks)
  })

  const onPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!e.isPrimary || e.button !== 0 || image === null) {
      return
    }
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    draft.current = startMark(tool, pointOf(e))
    paint(marks)
  }

  const onPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (draft.current === null || !e.isPrimary) {
      return
    }
    draft.current = extendMark(draft.current, pointOf(e))
    paint(marks)
  }

  const onPointerUp = (e: PointerEvent<HTMLCanvasElement>) => {
    if (draft.current === null || !e.isPrimary || image === null) {
      return
    }
    const done = finishMark(extendMark(draft.current, pointOf(e)), unit())
    draft.current = null
    if (done === null) {
      paint(marks)
    } else {
      setMarks((prev) => [...prev, done])
    }
  }

  const onPointerCancel = () => {
    draft.current = null
    paint(marks)
  }

  return {
    image,
    failed: failed || ink === null,
    marks,
    tool,
    setTool,
    undo: () => {
      setMarks((prev) => prev.slice(0, -1))
    },
    clear: () => {
      setMarks([])
    },
    pointer: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel },
  }
}
