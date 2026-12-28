/** Reads the file of a city. See cities/build.py for how it is written. */
export const Flag = { foot: 1, forward: 2, back: 4, steps: 8, tunnel: 16, bridge: 32, round: 64 } as const
export const Kind = { shelter: 0, metro: 1, parking: 2, pharmacy: 3, hospital: 4, drink: 5, fuel: 6, help: 7, town: 8 } as const

export interface Head {
  id: string; name: string; date: string; west: number; south: number; scale: number; w: number; h: number; speed: number[]
  count: { nodes: number; edges: number; turns: number; areas: number; lines: number; places: number; houses: number }
  sources: { owner: string; date: string; url: string; count: number }[]
  unknown: number // published shelters whose address is not on the map
  size: Record<'nodes' | 'edges' | 'turns' | 'areas' | 'lines' | 'places' | 'houses' | 'names', number>
}
export interface Place { id: number; kind: number; x: number; y: number; name: string; seats: number; wheels: boolean }
export interface Street { name: string; numbers: string[]; at: Float32Array }
/** Shapes one after another: the points of shape i are from[i]…from[i + 1]. */
export interface Shapes { kind: Uint8Array; ring: Uint32Array; from: Uint32Array; points: Float32Array }

/** Everything is in metres from the south-west corner; y grows to the north. */
export interface City {
  head: Head; width: number; height: number; names: string[]
  nodes: Float32Array
  a: Uint32Array; b: Uint32Array; kind: Uint8Array; flags: Uint8Array; name: Uint32Array; length: Float32Array
  /** Points of edges, with both ends. */
  from: Uint32Array; points: Float32Array
  /** Turns that the signs forbid: edge, node, edge. */
  turns: Uint32Array
  areas: Shapes; lines: { kind: Uint8Array; from: Uint32Array; points: Float32Array }
  places: Place[]; streets: Street[]
}

class Reader {
  constructor(private data: Uint8Array, private at: number, private readonly end: number) {}
  next(): number {
    let n = 0
    for (let shift = 1; ; shift *= 128) {
      if (this.at >= this.end) throw new Error('the file of the city is cut off')
      const byte = this.data[this.at++]!
      n += (byte & 127) * shift
      if (byte < 128) return n
    }
  }
  signed(): number {
    const n = this.next()
    return n % 2 ? -(n + 1) / 2 : n / 2
  }
  text(length: number): string {
    this.at += length
    return new TextDecoder().decode(this.data.subarray(this.at - length, this.at))
  }
}

class List {
  data = new Float32Array(1 << 16)
  length = 0
  push(x: number, y: number) {
    if (this.length + 2 > this.data.length) {
      const more = new Float32Array(this.data.length * 2)
      more.set(this.data)
      this.data = more
    }
    this.data[this.length++] = x
    this.data[this.length++] = y
  }
  done() { return this.data.slice(0, this.length) }
}

const METRE = 111320 // metres in a degree of latitude

export function place(head: Pick<Head, 'west' | 'south' | 'scale' | 'h'>) {
  const k = Math.cos(((head.south + head.h / head.scale / 2) * Math.PI) / 180)
  return {
    metres: (lon: number, lat: number): [number, number] => [(lon - head.west) * METRE * k, (lat - head.south) * METRE],
    degrees: (x: number, y: number) => ({ lon: head.west + x / METRE / k, lat: head.south + y / METRE }),
    kx: (METRE * k) / head.scale,
    ky: METRE / head.scale,
  }
}

export function readCity(data: Uint8Array): City {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (data.length < 8 || new TextDecoder().decode(data.subarray(0, 4)) !== 'DRG1') throw new Error('this is not a file of a city')
  const size = view.getUint32(4, true)
  const head = JSON.parse(new TextDecoder().decode(data.subarray(8, 8 + size))) as Head
  const { kx, ky } = place(head)
  let at = 8 + size
  const section = (key: keyof Head['size']) => new Reader(data, at, (at += head.size[key]))
  const count = head.count

  const nodes = new Float32Array(count.nodes * 2)
  let r = section('nodes')
  const raw = new Int32Array(count.nodes * 2)
  for (let i = 0, x = 0, y = 0; i < count.nodes; i++) {
    raw[2 * i] = x += r.signed()
    raw[2 * i + 1] = y += r.signed()
    nodes[2 * i] = x * kx
    nodes[2 * i + 1] = y * ky
  }

  const n = count.edges
  const [a, b, name, from] = [new Uint32Array(n), new Uint32Array(n), new Uint32Array(n), new Uint32Array(n + 1)]
  const [kind, flags, length] = [new Uint8Array(n), new Uint8Array(n), new Float32Array(n)]
  let points = new List()
  r = section('edges')
  for (let i = 0, last = 0; i < n; i++) {
    a[i] = last += r.next()
    b[i] = last + r.signed()
    kind[i] = r.next()
    flags[i] = r.next()
    name[i] = r.next()
    let [x, y] = [raw[2 * last]!, raw[2 * last + 1]!]
    let [px, py] = [nodes[2 * last]!, nodes[2 * last + 1]!]
    points.push(px, py)
    let long = 0
    const add = (qx: number, qy: number) => {
      long += Math.hypot(qx - px, qy - py)
      points.push(([px, py] = [qx, qy])[0]!, qy)
    }
    for (let k = r.next(); k > 0; k--) add((x += r.signed()) * kx, (y += r.signed()) * ky)
    add(nodes[2 * b[i]!]!, nodes[2 * b[i]! + 1]!)
    length[i] = Math.max(long, 0.5)
    from[i + 1] = points.length / 2
  }
  const edgePoints = points.done()

  r = section('turns')
  const turns = new Uint32Array(count.turns * 3)
  for (let i = 0, last = 0; i < count.turns; i++) turns.set([(last += r.next()), r.next(), r.next()], 3 * i)

  r = section('areas')
  const areas = { kind: new Uint8Array(count.areas), ring: new Uint32Array(count.areas + 1), from: [0], points: new Float32Array() }
  points = new List()
  for (let i = 0, x = 0, y = 0; i < count.areas; i++) {
    areas.kind[i] = r.next()
    for (let rings = r.next(); rings > 0; rings--) {
      for (let k = r.next(); k > 0; k--) points.push((x += r.signed()) * kx, (y += r.signed()) * ky)
      areas.from.push(points.length / 2)
    }
    areas.ring[i + 1] = areas.from.length - 1
  }
  areas.points = points.done()

  r = section('lines')
  const lines = { kind: new Uint8Array(count.lines), from: new Uint32Array(count.lines + 1), points: new Float32Array() }
  points = new List()
  for (let i = 0; i < count.lines; i++) {
    lines.kind[i] = r.next()
    for (let k = r.next(), x = 0, y = 0; k > 0; k--) points.push((x += r.signed()) * kx, (y += r.signed()) * ky)
    lines.from[i + 1] = points.length / 2
  }
  lines.points = points.done()

  const [atPlaces, atHouses] = [section('places'), section('houses')]
  const names = new TextDecoder().decode(data.subarray(at, at + head.size.names)).split('\n')
  const places: Place[] = Array.from({ length: count.places }, (_, id) => ({
    id, kind: atPlaces.next(), x: atPlaces.signed() * kx, y: atPlaces.signed() * ky, name: names[atPlaces.next()]!, seats: atPlaces.next(), wheels: atPlaces.next() === 1,
  }))
  const streets: Street[] = Array.from({ length: count.houses }, () => {
    const name = names[atHouses.next()]!
    const many = atHouses.next()
    const [numbers, where] = [[] as string[], new Float32Array(many * 2)]
    for (let i = 0, x = 0, y = 0; i < many; i++) {
      numbers.push(atHouses.text(atHouses.next()))
      where[2 * i] = (x += atHouses.signed()) * kx
      where[2 * i + 1] = (y += atHouses.signed()) * ky
    }
    return { name, numbers, at: where }
  })
  return { head, width: head.w * kx, height: head.h * ky, names, nodes, a, b, kind, flags, name, length, from, points: edgePoints, turns, areas: { ...areas, from: Uint32Array.from(areas.from) }, lines, places, streets }
}

/** Which things are near: the map is cut into squares, a square knows what touches it. */
export class Squares {
  private readonly from: Uint32Array
  private readonly items: Uint32Array
  private readonly columns: number
  private readonly rows: number
  private readonly seen: Uint32Array
  private turn = 0
  constructor(width: number, height: number, private readonly side: number, readonly boxes: Float32Array) {
    this.columns = Math.ceil(width / side) + 1
    this.rows = Math.ceil(height / side) + 1
    const n = boxes.length / 4
    this.seen = new Uint32Array(n)
    this.from = new Uint32Array(this.columns * this.rows + 1)
    for (let i = 0; i < n; i++) this.cover(i, (c) => this.from[c + 1]!++)
    for (let c = 1; c < this.from.length; c++) this.from[c]! += this.from[c - 1]!
    this.items = new Uint32Array(this.from.at(-1)!)
    const free = this.from.slice()
    for (let i = 0; i < n; i++) this.cover(i, (c) => (this.items[free[c]!++] = i))
  }
  private cover(i: number, f: (cell: number) => void) {
    const b = this.boxes
    this.cells(b[4 * i]!, b[4 * i + 1]!, b[4 * i + 2]!, b[4 * i + 3]!, f)
  }
  private cells(x0: number, y0: number, x1: number, y1: number, f: (cell: number) => void) {
    const clamp = (v: number, most: number) => Math.max(0, Math.min(most - 1, Math.floor(v / this.side)))
    for (let y = clamp(y0, this.rows); y <= clamp(y1, this.rows); y++) for (let x = clamp(x0, this.columns); x <= clamp(x1, this.columns); x++) f(y * this.columns + x)
  }
  /** Everything whose box touches this box, each thing once, in order. */
  find(x0: number, y0: number, x1: number, y1: number): number[] {
    const out: number[] = []
    const turn = ++this.turn
    const b = this.boxes
    this.cells(x0, y0, x1, y1, (c) => {
      for (let k = this.from[c]!; k < this.from[c + 1]!; k++) {
        const i = this.items[k]!
        if (this.seen[i] === turn) continue
        this.seen[i] = turn
        if (b[4 * i]! <= x1 && b[4 * i + 2]! >= x0 && b[4 * i + 1]! <= y1 && b[4 * i + 3]! >= y0) out.push(i)
      }
    })
    return out.sort((p, q) => p - q)
  }
}

export function boxesOf(from: ArrayLike<number>, points: Float32Array, count = from.length - 1): Float32Array {
  const out = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
    for (let k = from[i]!; k < from[i + 1]!; k++) {
      x0 = Math.min(x0, points[2 * k]!)
      x1 = Math.max(x1, points[2 * k]!)
      y0 = Math.min(y0, points[2 * k + 1]!)
      y1 = Math.max(y1, points[2 * k + 1]!)
    }
    out.set([x0, y0, x1, y1], 4 * i)
  }
  return out
}
