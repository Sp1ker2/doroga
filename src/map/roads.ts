import { boxesOf, Flag, Kind, Squares, type City, type Place } from './city'

export type Way = 'foot' | 'car'
export interface Point { x: number; y: number }
/** The nearest place on a road: `along` metres from the beginning of the edge. */
export interface Snap extends Point { edge: number; along: number; far: number }
export type Turn = 'start' | 'straight' | 'slight-left' | 'left' | 'sharp-left' | 'slight-right' | 'right' | 'sharp-right' | 'back' | 'round' | 'steps' | 'under' | 'finish'
export interface Step { turn: Turn; street: string; length: number; at: number; exit?: number }
export interface Route { points: Float32Array; /** metres from the start to each point */ along: Float32Array; length: number; seconds: number; steps: Step[] }

const FOOT = 1.3 // metres a second
/** Walking beside fast cars is unpleasant, steps are slow. */
const unpleasant = [9, 1.5, 1.25, 1.12, 1.05, 1, 1.02, 0.95, 0.95, 1.1]

class Heap {
  private keys: number[] = []
  private items: number[] = []
  get size() { return this.items.length }
  push(key: number, item: number) {
    const { keys, items } = this
    let i = items.length
    keys.push(key)
    items.push(item)
    while (i > 0) {
      const up = (i - 1) >> 1
      if (keys[up]! <= key) break
      keys[i] = keys[up]!
      items[i] = items[up]!
      i = up
    }
    keys[i] = key
    items[i] = item
  }
  pop(): [number, number] {
    const { keys, items } = this
    const top: [number, number] = [keys[0]!, items[0]!]
    const [key, item] = [keys.pop()!, items.pop()!]
    const n = items.length
    if (n) {
      let i = 0
      for (;;) {
        let c = 2 * i + 1
        if (c >= n) break
        if (c + 1 < n && keys[c + 1]! < keys[c]!) c++
        if (keys[c]! >= key) break
        keys[i] = keys[c]!
        items[i] = items[c]!
        i = c
      }
      keys[i] = key
      items[i] = item
    }
    return top
  }
}

export class Roads {
  private readonly from: Uint32Array
  private readonly out: Uint32Array // edges of a node
  private readonly squares: Squares
  private readonly shelters = new Map<number, { place: Place; snap: Snap }[]>()
  private readonly bans = new Set<number>() // node × edges, see key()
  // The answer of a search. A state is an edge and its direction: 2·edge for
  // forward, 2·edge + 1 for back. Bans on turns need to know where one came from.
  private readonly cost: Float64Array
  private readonly by: Int32Array
  private readonly mark: Uint32Array
  private turn = 0

  /** `corner`: seconds that a person on foot gives for one turn less. Easier to remember, easier to follow. */
  constructor(readonly city: City, private readonly corner = 4) {
    const n = city.nodes.length / 2
    this.from = new Uint32Array(n + 1)
    for (const list of [city.a, city.b]) for (const v of list) this.from[v + 1]!++
    for (let i = 1; i <= n; i++) this.from[i]! += this.from[i - 1]!
    this.out = new Uint32Array(city.a.length * 2)
    const free = this.from.slice()
    for (let e = 0; e < city.a.length; e++) {
      this.out[free[city.a[e]!]!++] = e
      this.out[free[city.b[e]!]!++] = e
    }
    this.squares = new Squares(city.width, city.height, 120, boxesOf(city.from, city.points))
    const states = city.a.length * 2
    ;[this.cost, this.by, this.mark] = [new Float64Array(states), new Int32Array(states), new Uint32Array(states)]
    for (let i = 0; i < city.turns.length; i += 3) this.bans.add(this.key(city.turns[i]!, city.turns[i + 1]!, city.turns[i + 2]!))
    for (const place of city.places) {
      if (place.kind > Kind.parking) continue
      const snap = this.snap(place, 'foot', 150)
      if (snap) this.shelters.set(snap.edge, [...(this.shelters.get(snap.edge) ?? []), { place, snap }])
    }
  }

  near(x: number, y: number, far: number) { return this.squares.find(x - far, y - far, x + far, y + far) }

  snap(p: Point, way: Way, limit = 1500): Snap | null {
    const { from, points, flags } = this.city
    const need = way === 'foot' ? Flag.foot : Flag.forward | Flag.back
    for (let reach = 40; ; reach = Math.min(limit, reach * 3)) {
      let best: Snap | null = null
      for (const edge of this.near(p.x, p.y, reach)) {
        if (!(flags[edge]! & need)) continue
        let along = 0
        for (let k = from[edge]!; k + 1 < from[edge + 1]!; k++) {
          const [ax, ay, bx, by] = [points[2 * k]!, points[2 * k + 1]!, points[2 * k + 2]!, points[2 * k + 3]!]
          const [dx, dy] = [bx - ax, by - ay]
          const size = Math.hypot(dx, dy)
          const t = size ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / size / size)) : 0
          const [x, y] = [ax + dx * t, ay + dy * t]
          const far = Math.hypot(p.x - x, p.y - y)
          if (far < (best?.far ?? reach)) best = { edge, x, y, far, along: along + size * t }
          along += size
        }
      }
      if (best || reach >= limit) return best
    }
  }

  /** Seconds for a metre of an edge, or infinity in a forbidden direction. */
  private pace(edge: number, forward: boolean, way: Way): number {
    const { flags, kind, head } = this.city
    if (way === 'foot') return flags[edge]! & Flag.foot ? (unpleasant[kind[edge]!]! * (flags[edge]! & Flag.steps ? 1.6 : 1)) / FOOT : Infinity
    return flags[edge]! & (forward ? Flag.forward : Flag.back) ? 3.6 / head.speed[kind[edge]!]! : Infinity
  }

  /** An edge ends in two nodes at most, so the edges and the side are enough. */
  private key(from: number, node: number, to: number) { return (from * this.city.a.length + to) * 2 + (this.city.b[from] === node ? 0 : 1) }

  /** The node where a state ends. */
  private end(state: number) { return (state & 1 ? this.city.a : this.city.b)[state >> 1]! }

  /** Extra seconds for a turn. A car has to brake and to let others pass. */
  private bend(way: Way, from: number, forward: boolean, to: number, on: boolean): number {
    if (way === 'foot' && !this.corner) return 0
    const p = this.city.points
    const at = (edge: number, i: number) => 2 * (i < 0 ? this.city.from[edge + 1]! + i : this.city.from[edge]! + i)
    const [a, b] = forward ? [at(from, -2), at(from, -1)] : [at(from, 1), at(from, 0)]
    const [c, d] = on ? [at(to, 0), at(to, 1)] : [at(to, -1), at(to, -2)]
    const [ux, uy, vx, vy] = [p[b]! - p[a]!, p[b + 1]! - p[a + 1]!, p[d]! - p[c]!, p[d + 1]! - p[c + 1]!]
    const angle = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy) // to the left is positive
    if (way === 'foot') return Math.abs(angle) < 0.6 ? 0 : this.corner
    return Math.abs(angle) < 0.6 ? 1 : angle > 0 ? 12 : 6
  }

  /** Walks over the graph from a place. `done` is asked at every state, in the order of cost. */
  private walk(start: Snap, way: Way, rest: (node: number) => number, done: (state: number, node: number, cost: number) => boolean) {
    const { a, b, length } = this.city
    this.turn++
    const heap = new Heap()
    const add = (state: number, cost: number, by: number) => {
      if (!(cost < Infinity) || (this.mark[state] === this.turn && this.cost[state]! <= cost)) return
      this.mark[state] = this.turn
      this.cost[state] = cost
      this.by[state] = by
      heap.push(cost + rest(this.end(state)), state)
    }
    add(2 * start.edge, (length[start.edge]! - start.along) * this.pace(start.edge, true, way), -1)
    add(2 * start.edge + 1, start.along * this.pace(start.edge, false, way), -1)
    while (heap.size) {
      const [key, state] = heap.pop()
      const cost = this.cost[state]!
      const node = this.end(state)
      if (key > cost + rest(node) + 1e-6) continue // a better way has been found since
      if (done(state, node, cost)) return
      const was = state >> 1
      const alone = this.from[node + 1]! - this.from[node]! === 1
      for (let k = this.from[node]!; k < this.from[node + 1]!; k++) {
        const e = this.out[k]!
        // A car turns round only where the road ends.
        if (way === 'car' && ((e === was && !alone) || this.bans.has(this.key(was, node, e)))) continue
        for (const forward of a[e] === b[e] ? [true, false] : [a[e] === node]) {
          const pace = this.pace(e, forward, way)
          if (pace < Infinity) add(2 * e + (forward ? 0 : 1), cost + length[e]! * pace + this.bend(way, was, !(state & 1), e, forward), state)
        }
      }
    }
  }

  route(start: Point, end: Point, way: Way): Route | null {
    const [from, to] = [this.snap(start, way), this.snap(end, way)]
    return from && to && this.between(from, to, way)
  }

  private between(from: Snap, to: Snap, way: Way): Route | null {
    const { a, b, length, nodes } = this.city
    const fastest = way === 'foot' ? 0.95 / FOOT : 3.6 / Math.max(...this.city.head.speed)
    const rest = (n: number) => Math.hypot(nodes[2 * n]! - to.x, nodes[2 * n + 1]! - to.y) * fastest
    let best = Infinity
    let last = -1 // the state before the last edge
    let [enter, leave] = [from.along, to.along] // where the last edge begins for us
    if (from.edge === to.edge) best = Math.abs(to.along - from.along) * this.pace(from.edge, to.along >= from.along, way)
    if (Number.isNaN(best)) best = Infinity // no distance in a forbidden direction
    this.walk(from, way, rest, (state, node, cost) => {
      if (cost + rest(node) >= best) return true
      if (way === 'car' && (state >> 1 === to.edge || this.bans.has(this.key(state >> 1, node, to.edge)))) return false
      for (const forward of [true, false]) {
        if (node !== (forward ? a : b)[to.edge]) continue
        const c = cost + (forward ? to.along : length[to.edge]! - to.along) * this.pace(to.edge, forward, way)
        if (c < best) [best, last, enter, leave] = [c, state, forward ? 0 : length[to.edge]!, to.along]
      }
      return false
    })
    if (best === Infinity) return null
    const legs = [{ edge: to.edge, from: enter, to: leave }]
    for (let s = last; s >= 0; s = this.by[s]!) {
      const e = s >> 1
      legs.push({ edge: e, from: this.by[s]! < 0 ? from.along : s & 1 ? length[e]! : 0, to: s & 1 ? 0 : length[e]! })
    }
    legs.reverse()
    return this.describe(legs.filter((l) => l.from !== l.to || legs.length === 1), best, way)
  }

  /** The nearest places to hide, by the way on foot and not by the straight line. */
  hide(start: Point, count: number): { place: Place; route: Route }[] {
    const from = this.snap(start, 'foot')
    if (!from) return []
    const { a, b, length } = this.city
    const found = new Map<number, { place: Place; snap: Snap; cost: number }>()
    const see = (edge: number, cost: (s: Snap) => number) => {
      for (const s of this.shelters.get(edge) ?? []) {
        // Metro and car parks go down when there is a real shelter not much farther.
        const c = cost(s.snap) + (s.snap.far * 1.3) / FOOT + (s.place.kind === Kind.parking ? 180 : 0)
        if (c < (found.get(s.place.id)?.cost ?? Infinity)) found.set(s.place.id, { ...s, cost: c })
      }
    }
    see(from.edge, (s) => Math.abs(s.along - from.along) * this.pace(from.edge, true, 'foot'))
    const enough = () => [...found.values()].sort((p, q) => p.cost - q.cost)[count - 1]?.cost ?? Infinity
    let limit = enough()
    this.walk(from, 'foot', () => 0, (_, node, cost) => {
      if (cost > limit) return true
      for (let k = this.from[node]!; k < this.from[node + 1]!; k++) {
        const e = this.out[k]!
        if (!this.shelters.has(e) || !(this.city.flags[e]! & Flag.foot)) continue
        const pace = this.pace(e, true, 'foot')
        see(e, (s) => cost + (node === a[e] ? s.along : length[e]! - s.along) * pace)
        if (a[e] === b[e]) see(e, (s) => cost + s.along * pace)
        limit = enough()
      }
      return false
    })
    return [...found.values()].sort((p, q) => p.cost - q.cost).slice(0, count).flatMap(({ place, snap }) => {
      const route = this.between(from, snap, 'foot')
      return route ? [{ place, route }] : []
    })
  }

  private describe(legs: { edge: number; from: number; to: number }[], seconds: number, way: Way): Route {
    const { from, points, name, names, flags } = this.city
    const line: number[] = []
    const add = (x: number, y: number) => {
      if (line.at(-2) !== x || line.at(-1) !== y) line.push(x, y)
    }
    const starts: number[] = [] // the point where a leg begins
    for (const leg of legs) {
      const part: number[] = []
      const [low, high] = [Math.min(leg.from, leg.to), Math.max(leg.from, leg.to)]
      let along = 0
      for (let k = from[leg.edge]!; k + 1 < from[leg.edge + 1]!; k++) {
        const [ax, ay, bx, by] = [points[2 * k]!, points[2 * k + 1]!, points[2 * k + 2]!, points[2 * k + 3]!]
        const size = Math.hypot(bx - ax, by - ay)
        const cut = (m: number) => { const t = size ? (m - along) / size : 0; part.push(ax + (bx - ax) * t, ay + (by - ay) * t) }
        if (along + size >= low && along <= high) {
          if (!part.length) cut(Math.max(low, along))
          cut(Math.min(high, along + size))
        }
        along += size
      }
      if (leg.to < leg.from) for (let i = 0, j = part.length - 2; i < j; i += 2, j -= 2) [part[i], part[i + 1], part[j], part[j + 1]] = [part[j]!, part[j + 1]!, part[i]!, part[i + 1]!]
      starts.push(Math.max(0, line.length / 2 - 1))
      for (let i = 0; i < part.length; i += 2) add(part[i]!, part[i + 1]!)
    }
    const n = line.length / 2
    const along = new Float32Array(n)
    for (let i = 1; i < n; i++) along[i] = along[i - 1]! + Math.hypot(line[2 * i]! - line[2 * i - 2]!, line[2 * i + 1]! - line[2 * i - 1]!)
    const total = along[n - 1] ?? 0

    const heading = (at: number, side: 1 | -1) => {
      // Looks 12 metres away: the first metres after a crossing are often crooked.
      let i = at
      while (i + side >= 0 && i + side < n && Math.abs(along[i]! - along[at]!) < 12) i += side
      return Math.atan2((line[2 * i]! - line[2 * at]!) * side, (line[2 * i + 1]! - line[2 * at + 1]!) * side)
    }
    const steps: Step[] = [{ turn: 'start', street: names[name[legs[0]!.edge]!]!, length: 0, at: 0 }]
    let exit = 0
    for (let i = 1; i < legs.length; i++) {
      const [was, now] = [legs[i - 1]!.edge, legs[i]!.edge]
      const at = along[starts[i]!]!
      const last = steps.at(-1)!
      const street = names[name[now]!]!
      const ring = way === 'car' && flags[now]! & Flag.round
      if (ring) {
        if (!(flags[was]! & Flag.round)) steps.push({ turn: 'round', street: '', length: 0, at, exit: (exit = 0) })
        else if (this.exits(was, legs[i - 1]!.to !== 0)) exit++
        continue
      }
      if (way === 'car' && flags[was]! & Flag.round) {
        Object.assign(last, { street, exit: exit + 1 })
        continue
      }
      if (way === 'foot') {
        const special = (flag: number) => flags[now]! & flag && !(flags[was]! & flag)
        if (special(Flag.steps) || special(Flag.tunnel)) {
          steps.push({ turn: special(Flag.tunnel) ? 'under' : 'steps', street, length: 0, at })
          continue
        }
      }
      let angle = ((heading(starts[i]!, 1) - heading(starts[i]!, -1)) * 180) / Math.PI
      angle = ((angle + 540) % 360) - 180
      const size = Math.abs(angle)
      const side = angle > 0 ? 'right' : 'left'
      const turn: Turn = size < 28 ? 'straight' : size < 55 ? `slight-${side}` : size < 125 ? side : size < 165 ? `sharp-${side}` : 'back'
      if (turn === 'straight') {
        // The street has only changed its name, or got one.
        if (!last.street && street && at - last.at < 60) last.street = street
        continue
      }
      // A bend of the same street is not a turn, if there is nowhere else to go.
      if (size < 55 && street === names[name[was]!] && street) continue
      steps.push({ turn, street, length: 0, at })
    }
    steps.push({ turn: 'finish', street: '', length: 0, at: total })
    for (let i = 0; i + 1 < steps.length; i++) steps[i]!.length = steps[i + 1]!.at - steps[i]!.at
    return { points: Float32Array.from(line), along, length: total, seconds: way === 'foot' ? total / FOOT : seconds, steps }
  }

  /** Can one leave the ring at the end of this edge? */
  private exits(edge: number, forward: boolean): boolean {
    const { a, b, flags } = this.city
    const node = forward ? b[edge]! : a[edge]!
    for (let k = this.from[node]!; k < this.from[node + 1]!; k++) {
      const e = this.out[k]!
      if (!(flags[e]! & Flag.round) && this.pace(e, a[e] === node, 'car') < Infinity) return true
    }
    return false
  }
}

/** How far along the route a place is, looking forward from where we were. */
export function progress(route: Route, p: Point, was = 0): { along: number; far: number } {
  let best = { along: was, far: Infinity }
  for (let i = 0; i + 1 < route.along.length; i++) {
    const [ax, ay, bx, by] = [route.points[2 * i]!, route.points[2 * i + 1]!, route.points[2 * i + 2]!, route.points[2 * i + 3]!]
    const size = route.along[i + 1]! - route.along[i]!
    const t = size ? Math.max(0, Math.min(1, ((p.x - ax) * (bx - ax) + (p.y - ay) * (by - ay)) / size / size)) : 0
    const along = route.along[i]! + size * t
    const far = Math.hypot(p.x - ax - (bx - ax) * t, p.y - ay - (by - ay) * t)
    // The way may pass the same place twice: do not jump far.
    if (far + Math.abs(along - was) * 0.05 < best.far + Math.abs(best.along - was) * 0.05) best = { along, far }
  }
  return best
}

export function pointAt(route: Route, along: number): Point {
  const list = route.along
  let i = 0
  while (i + 2 < list.length && list[i + 1]! < along) i++
  const size = (list[i + 1] ?? 0) - list[i]!
  const t = size ? Math.max(0, Math.min(1, (along - list[i]!) / size)) : 0
  const at = (k: number) => route.points[Math.min(2 * i + k, route.points.length - 2 + (k % 2))]!
  return { x: at(0) + (at(2) - at(0)) * t, y: at(1) + (at(3) - at(1)) * t }
}
