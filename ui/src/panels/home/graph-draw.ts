import { PLANET, PLANET_SHAPES, type PlanetShape } from '@/components/planet-shape'
import type { GraphInk } from './graph-ink'
import { drawLabels } from './graph-labels'
import { DIM, type Scene } from './graph-scene'
import type { SimEdge, SimNode } from './graph-sim'

const GRID = 40
/** The grid's dots sit back behind everything else. */
const GRID_ALPHA = 0.7

const nodeOf = (end: SimEdge['source']): SimNode | null => (typeof end === 'object' ? end : null)

function drawGrid(ctx: CanvasRenderingContext2D, scene: Scene): void {
  const { view, width, height, ink } = scene
  if (view.k < 0.4) {
    return
  }
  const step = GRID * view.k
  ctx.fillStyle = ink.border
  ctx.globalAlpha = GRID_ALPHA
  for (let x = view.x % step; x < width; x += step) {
    for (let y = view.y % step; y < height; y += step) {
      ctx.fillRect(Math.round(x), Math.round(y), 1, 1)
    }
  }
  ctx.globalAlpha = 1
}

interface EdgeStyle {
  colour: string
  alpha: number
  /** In screen pixels. */
  width: number
}

/** Live edges take their agent's colour: the source's, or the target's for a line from a source. */
function edgeStyle(edge: SimEdge, ends: [SimNode, SimNode], ink: GraphInk): EdgeStyle {
  if (edge.spec.live) {
    const agent = edge.spec.kind === 'source' ? ends[1] : ends[0]
    return { colour: ink.agent(agent.color), alpha: 0.95, width: 1.75 }
  }
  return { colour: ink.muted, alpha: 0.6, width: 1 }
}

function drawEdges(ctx: CanvasRenderingContext2D, scene: Scene): void {
  const { k } = scene.view
  const offset = scene.motion ? -(scene.time / 40) / k : 0
  for (const edge of scene.edges) {
    const [source, target] = [nodeOf(edge.source), nodeOf(edge.target)]
    if (source === null || target === null) {
      continue
    }
    const style = edgeStyle(edge, [source, target], scene.ink)
    const focused = scene.focus === null || (scene.focus.has(source.id) && scene.focus.has(target.id))
    ctx.globalAlpha = focused ? style.alpha : style.alpha * DIM
    ctx.strokeStyle = style.colour
    ctx.lineWidth = style.width / k
    ctx.setLineDash(edge.spec.live ? [5 / k, 4 / k] : [])
    ctx.lineDashOffset = edge.spec.live ? offset : 0
    ctx.beginPath()
    ctx.moveTo(source.x ?? 0, source.y ?? 0)
    ctx.lineTo(target.x ?? 0, target.y ?? 0)
    ctx.stroke()
  }
  ctx.setLineDash([])
  ctx.globalAlpha = 1
}

/** One orbit of a running agent's arc, as the list's planet turns. */
const ORBIT_MS = 2400

interface Disc {
  x: number
  y: number
  r: number
  /** One screen pixel in the world. */
  px: number
  colour: string
}

/** The ring round a planet: the turning orbit, the attention colour or the failure colour. */
function drawRing(ctx: CanvasRenderingContext2D, ring: PlanetShape['ring'], disc: Disc, scene: Scene) {
  if (ring === null) {
    return
  }
  const { x, y, r, px, colour } = disc
  const unit = r / PLANET.body
  const radius = PLANET.ring * unit
  ctx.save()
  ctx.lineWidth = Math.max(PLANET.ringWidth * unit, 1.5 * px)
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, 2 * Math.PI)
  if (ring === 'orbit') {
    ctx.strokeStyle = colour
    ctx.globalAlpha *= 0.25
    ctx.stroke()
    ctx.globalAlpha /= 0.25
    const start = scene.motion ? ((scene.time % ORBIT_MS) / ORBIT_MS) * 2 * Math.PI : -Math.PI / 2
    ctx.beginPath()
    ctx.arc(x, y, radius, start, start + PLANET.arc * 2 * Math.PI)
  } else {
    ctx.strokeStyle = ring === 'attention' ? scene.ink.needsYou : scene.ink.destructive
  }
  ctx.stroke()
  ctx.restore()
}

/** The planet's body: filled, hollow with a faint tint, or half filled, with its core mark. */
function drawBody(ctx: CanvasRenderingContext2D, shape: PlanetShape, disc: Disc): void {
  const { x, y, r, px, colour } = disc
  ctx.fillStyle = colour
  if (shape.body === 'full') {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 2 * Math.PI)
    ctx.fill()
    return
  }
  const outline = Math.max((PLANET.outline * r) / PLANET.body, 1.5 * px)
  const inner = r - outline / 2
  ctx.save()
  ctx.globalAlpha *= 0.18
  ctx.beginPath()
  ctx.arc(x, y, inner, 0, 2 * Math.PI)
  ctx.fill()
  ctx.restore()
  ctx.strokeStyle = colour
  ctx.lineWidth = outline
  ctx.setLineDash(shape.dashed ? [(2 * Math.PI * inner) / 10, (2 * Math.PI * inner) / 15] : [])
  ctx.stroke()
  ctx.setLineDash([])
  ctx.beginPath()
  if (shape.body === 'half') {
    ctx.arc(x, y, inner, Math.PI / 2, (3 * Math.PI) / 2)
  } else if (shape.core === 'dot') {
    ctx.arc(x, y, r * 0.3, 0, 2 * Math.PI)
  } else if (shape.core === 'square') {
    ctx.rect(x - r * 0.3, y - r * 0.3, r * 0.6, r * 0.6)
  }
  ctx.fill()
}

/** An agent as the same planet the list draws: its colour, and its state in the planet's shape. */
function drawAgent(ctx: CanvasRenderingContext2D, node: SimNode, scene: Scene): void {
  const { ink } = scene
  const colour = node.status === 'archived' ? ink.muted : ink.agent(node.color)
  const disc = { x: node.x ?? 0, y: node.y ?? 0, r: node.radius, px: 1 / scene.view.k, colour }
  const shape = PLANET_SHAPES[node.status ?? 'idle']
  drawRing(ctx, shape.ring, disc, scene)
  drawBody(ctx, shape, disc)
}

function drawNode(ctx: CanvasRenderingContext2D, node: SimNode, scene: Scene): void {
  const { ink } = scene
  const { k } = scene.view
  const [x, y, r] = [node.x ?? 0, node.y ?? 0, node.radius]
  ctx.globalAlpha =
    (scene.focus === null || scene.focus.has(node.id) ? 1 : DIM) * (node.status === 'archived' ? 0.5 : 1)
  ctx.lineWidth = 1.25 / k
  switch (node.kind) {
    case 'agent':
      drawAgent(ctx, node, scene)
      return
    case 'subagent':
      ctx.fillStyle = ink.background
      ctx.strokeStyle = ink.agent(node.color)
      ctx.lineWidth = 2 / k
      ctx.beginPath()
      ctx.arc(x, y, r, 0, 2 * Math.PI)
      ctx.fill()
      ctx.stroke()
      return
    case 'tool':
      ctx.fillStyle = ink.agent(node.color)
      ctx.fillRect(x - r, y - r, 2 * r, 2 * r)
      return
    case 'repo':
      ctx.fillStyle = ink.card
      ctx.strokeStyle = ink.muted
      ctx.fillRect(x - r, y - r, 2 * r, 2 * r)
      ctx.strokeRect(x - r, y - r, 2 * r, 2 * r)
      return
    case 'source':
      ctx.fillStyle = ink.card
      ctx.strokeStyle = ink.muted
      ctx.beginPath()
      ctx.moveTo(x, y - r)
      ctx.lineTo(x + r, y)
      ctx.lineTo(x, y + r)
      ctx.lineTo(x - r, y)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
  }
}

/** Draws one frame: the grid, edges and nodes in the world, then the labels crisp on screen. */
export function drawScene(ctx: CanvasRenderingContext2D, scene: Scene): void {
  const { dpr, view } = scene
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, scene.width, scene.height)
  drawGrid(ctx, scene)
  ctx.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * view.x, dpr * view.y)
  drawEdges(ctx, scene)
  for (const node of scene.nodes) {
    drawNode(ctx, node, scene)
  }
  ctx.globalAlpha = 1
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  drawLabels(ctx, scene)
}
