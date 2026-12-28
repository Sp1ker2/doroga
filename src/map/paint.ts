import { boxesOf, Flag, Squares, type City } from './city'

export const TILE = 320 // css pixels
export type Look = 'day' | 'night'
interface Colours { land: string; water: string; green: string; house: string; houseLine: string; edge: string; road: string; big: string; bigEdge: string; path: string; rail: string }
export const colours: Record<Look, Colours> = {
  day: { land: '#eceff1', water: '#a8d4f0', green: '#cde7c4', house: '#dcdfe5', houseLine: '#c6cbd4', edge: '#c3c9d2', road: '#ffffff', big: '#ffd95e', bigEdge: '#dfae2a', path: '#a9917a', rail: '#a5abb5' },
  night: { land: '#12181f', water: '#17364f', green: '#17291f', house: '#1c242e', houseLine: '#27313d', edge: '#0c1116', road: '#36424f', big: '#7d6a2c', bigEdge: '#0c1116', path: '#5d564d', rail: '#3d4650' },
}
/** Width of a road in metres, and the least width in pixels. */
const WIDE = [[17, 2.6], [15, 2.4], [13, 2.1], [11, 1.8], [9, 1.3], [7, 0.9], [4, 0.7], [6, 0.8], [1.8, 0.8], [3, 0.8]] as const
/** The least scale (pixels in a metre) where a class of roads is seen. */
export const SEEN = [0, 0, 0, 0, 0.02, 0.05, 0.22, 0.1, 0.4, 0.2] as const

export interface Label { text: string; x: number; y: number; angle: number; weight: number }

export class Painter {
  private readonly edges: Squares
  private readonly areas: Squares
  private readonly lines: Squares
  private readonly houses: Squares
  private readonly numbers: string[] = []
  private readonly homes: Float32Array

  constructor(private readonly city: City) {
    const { width, height } = city
    this.edges = new Squares(width, height, 250, boxesOf(city.from, city.points))
    this.areas = new Squares(width, height, 400, boxesOf(Array.from(city.areas.ring, (r) => city.areas.from[r]!), city.areas.points))
    this.lines = new Squares(width, height, 1000, boxesOf(city.lines.from, city.lines.points))
    const boxes: number[] = []
    for (const s of city.streets) s.numbers.forEach((n, i) => (this.numbers.push(n), boxes.push(s.at[2 * i]!, s.at[2 * i + 1]!, s.at[2 * i]!, s.at[2 * i + 1]!)))
    this.homes = Float32Array.from(boxes)
    this.houses = new Squares(width, height, 250, this.homes)
  }

  /** A square of the map: column and row are counted from the north-west corner. */
  tile(ctx: OffscreenCanvasRenderingContext2D, column: number, row: number, scale: number, ratio: number, look: Look) {
    const { city } = this
    const c = colours[look]
    const side = TILE / scale
    const [x0, y1] = [column * side, city.height - row * side]
    const [x1, y0] = [x0 + side, y1 - side]
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = c.land
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    ctx.setTransform(scale * ratio, 0, 0, -scale * ratio, -x0 * scale * ratio, y1 * scale * ratio)
    ctx.lineJoin = 'round'
    const px = 1 / scale
    const pad = 12 + 2 * px
    const inside = [x0 - pad, y0 - pad, x1 + pad, y1 + pad] as const

    const { kind, ring, from, points } = city.areas
    const layer = (want: number, fill: string, least: number, line?: string) => {
      ctx.beginPath()
      for (const i of this.areas.find(...inside)) {
        if (kind[i] !== want) continue
        const b = this.areas.boxes
        if (Math.max(b[4 * i + 2]! - b[4 * i]!, b[4 * i + 3]! - b[4 * i + 1]!) * scale < least) continue
        for (let r = ring[i]!; r < ring[i + 1]!; r++) {
          for (let k = from[r]!; k < from[r + 1]!; k++) k === from[r] ? ctx.moveTo(points[2 * k]!, points[2 * k + 1]!) : ctx.lineTo(points[2 * k]!, points[2 * k + 1]!)
          ctx.closePath()
        }
      }
      ctx.fillStyle = fill
      ctx.fill('evenodd')
      if (line) {
        ctx.strokeStyle = line
        ctx.lineWidth = px * 0.8
        ctx.stroke()
      }
    }
    layer(1, c.green, 3)
    layer(0, c.water, 2)
    if (scale > 0.18) layer(2, c.house, 1.5, scale > 0.7 ? c.houseLine : undefined)

    for (const i of this.lines.find(...inside)) {
      if (scale < 0.08 && city.lines.kind[i]) continue
      ctx.beginPath()
      this.trace(ctx, city.lines.from, city.lines.points, i)
      ctx.strokeStyle = city.lines.kind[i] ? c.water : c.rail
      ctx.lineWidth = city.lines.kind[i] ? Math.max(4, px) : Math.max(1.6, px)
      ctx.setLineDash(city.lines.kind[i] ? [] : [9 * px, 3 * px])
      ctx.stroke()
    }
    ctx.setLineDash([])

    const groups: number[][] = Array.from({ length: 10 }, () => [])
    for (const e of this.edges.find(...inside)) if (scale >= SEEN[city.kind[e]!]!) groups[city.kind[e]!]!.push(e)
    const draw = (k: number, colour: string, extra: number, dash?: number[], some = (_: number) => true) => {
      ctx.beginPath()
      for (const e of groups[k]!) if (some(e)) this.trace(ctx, city.from, city.points, e)
      const [metres, least] = WIDE[k]!
      ctx.lineWidth = Math.max(metres, least * px) + extra * px
      ctx.strokeStyle = colour
      ctx.setLineDash(dash ?? [])
      ctx.stroke()
    }
    ctx.lineCap = 'round'
    const paths = [9, 8]
    for (const k of paths) draw(k, c.path, 0, [4 * px, 3 * px], (e) => !(city.flags[e]! & Flag.steps))
    ctx.lineCap = 'butt'
    for (const k of paths) draw(k, c.path, 2, [1.6 * px, 1.6 * px], (e) => !!(city.flags[e]! & Flag.steps))
    ctx.lineCap = 'round'
    ctx.setLineDash([])
    if (scale > 0.07) for (let k = 7; k >= 0; k--) draw(k, k < 3 ? c.bigEdge : c.edge, 1.8)
    for (let k = 7; k >= 0; k--) draw(k, k < 3 ? c.big : c.road, 0)
  }

  private trace(ctx: OffscreenCanvasRenderingContext2D, from: Uint32Array, points: Float32Array, i: number) {
    for (let k = from[i]!; k < from[i + 1]!; k++) k === from[i] ? ctx.moveTo(points[2 * k]!, points[2 * k + 1]!) : ctx.lineTo(points[2 * k]!, points[2 * k + 1]!)
  }

  /** Names of streets for a view. Where to put them is decided later, on the screen. */
  labels(x0: number, y0: number, x1: number, y1: number, scale: number): Label[] {
    const { city } = this
    const best = new Map<string, Label>()
    const cell = 420 / scale
    for (const e of this.edges.find(x0, y0, x1, y1)) {
      const text = city.names[city.name[e]!]!
      const kind = city.kind[e]!
      if (!text || (kind > 7 && scale < 1.2) || scale < [0.03, 0.03, 0.05, 0.09, 0.16, 0.32, 0.8, 0.5][Math.min(kind, 7)]!) continue
      const [first, last] = [city.from[e]!, city.from[e + 1]! - 1]
      // The longest straight piece holds the name best.
      let [size, at] = [0, first]
      for (let k = first; k < last; k++) {
        const d = Math.hypot(city.points[2 * k + 2]! - city.points[2 * k]!, city.points[2 * k + 3]! - city.points[2 * k + 1]!)
        if (d > size) [size, at] = [d, k]
      }
      const [ax, ay, bx, by] = [city.points[2 * at]!, city.points[2 * at + 1]!, city.points[2 * at + 2]!, city.points[2 * at + 3]!]
      const [x, y] = [(ax + bx) / 2, (ay + by) / 2]
      if (x < x0 || x > x1 || y < y0 || y > y1) continue
      const weight = size * scale + (8 - kind) * 30
      const key = `${text}/${Math.floor(x / cell)}/${Math.floor(y / cell)}`
      if (weight > (best.get(key)?.weight ?? 0)) best.set(key, { text, x, y, angle: Math.atan2(by - ay, bx - ax), weight })
    }
    const out = [...best.values()].sort((p, q) => q.weight - p.weight).slice(0, 160)
    if (scale >= 1.7) for (const i of this.houses.find(x0, y0, x1, y1).slice(0, 400)) out.push({ text: this.numbers[i]!, x: this.homes[4 * i]!, y: this.homes[4 * i + 1]!, angle: NaN, weight: 0 })
    return out
  }
}
