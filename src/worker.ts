import { readCity, type City } from './map/city'
import { Painter, TILE, type Look } from './map/paint'
import { Roads, type Point, type Way } from './map/roads'
import { Finder } from './map/search'
import { Walker } from './where/walker'

let city: City
let roads: Roads
let painter: Painter
let finder: Finder
let walker: Walker

const actions = {
  async open(packed: ArrayBuffer) {
    const plain = new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))
    city = readCity(new Uint8Array(await new Response(plain).arrayBuffer()))
    roads = new Roads(city)
    painter = new Painter(city)
    finder = new Finder(city)
    walker = new Walker(roads)
    return { head: city.head, width: city.width, height: city.height, places: city.places }
  },
  tile(column: number, row: number, scale: number, ratio: number, look: Look) {
    const side = Math.round(TILE * ratio)
    const canvas = new OffscreenCanvas(side, side)
    painter.tile(canvas.getContext('2d', { alpha: false })!, column, row, scale, side / TILE, look)
    return canvas.transferToImageBitmap()
  },
  labels: (x0: number, y0: number, x1: number, y1: number, scale: number) => painter.labels(x0, y0, x1, y1, scale),
  route: (from: Point, to: Point, way: Way, course: number | null) => roads.route(from, to, way, course),
  hide: (from: Point, count: number) => roads.hide(from, count),
  find: (text: string, near: Point | null) => finder.find(text, near),
  name: (p: Point) => finder.name(p.x, p.y, (far) => roads.near(p.x, p.y, far)),
  walk: (p: Point, spread: number) => walker.start(p, spread),
  step: (degrees: number) => walker.step(degrees),
}
export type Actions = typeof actions

onmessage = async ({ data }: MessageEvent<{ id: number; what: keyof Actions; args: unknown[] }>) => {
  try {
    const value = await (actions[data.what] as (...a: unknown[]) => unknown)(...data.args)
    postMessage({ id: data.id, value }, { transfer: value instanceof ImageBitmap ? [value] : [] })
  } catch (e) {
    postMessage({ id: data.id, error: e instanceof Error ? e.message : String(e) })
  }
}
