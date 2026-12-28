import { Flag, type City } from '../map/city'

export interface Road { line: [number, number][]; name?: string; kind?: number; flags?: number }
const both = Flag.foot | Flag.forward | Flag.back

/** A small town out of a list of roads. They meet where their ends are the same. */
export function town(roads: Road[], more: Partial<City> = {}, bans: [number, [number, number], number][] = []): City {
  const nodes: [number, number][] = []
  const node = (p: [number, number]) => {
    const i = nodes.findIndex((q) => q[0] === p[0] && q[1] === p[1])
    return i < 0 ? nodes.push(p) - 1 : i
  }
  const names = ['', ...new Set(roads.map((r) => r.name ?? '').filter(Boolean))]
  const from = [0]
  for (const r of roads) from.push(from.at(-1)! + r.line.length)
  const ends = roads.map((r) => [node(r.line[0]!), node(r.line.at(-1)!)] as const)
  const n = roads.length
  return {
    head: { id: 'town', name: 'Містечко', date: '2026-12-01', west: 30, south: 50, scale: 1e5, w: 2800, h: 1800, speed: [100, 80, 55, 50, 45, 30, 15, 0, 0, 12], sources: [], unknown: 0, count: { nodes: nodes.length, edges: n, turns: bans.length, areas: 0, lines: 0, places: 0, houses: 0 }, size: {} as never },
    width: 2000, height: 2000, names, nodes: Float32Array.from(nodes.flat()),
    a: Uint32Array.from(ends, (e) => e[0]), b: Uint32Array.from(ends, (e) => e[1]),
    kind: Uint8Array.from(roads, (r) => r.kind ?? 5), flags: Uint8Array.from(roads, (r) => r.flags ?? both), name: Uint32Array.from(roads, (r) => names.indexOf(r.name ?? '')),
    length: Float32Array.from(roads, (r) => r.line.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - r.line[i]![0], p[1] - r.line[i]![1]), 0)),
    from: Uint32Array.from(from), points: Float32Array.from(roads.flatMap((r) => r.line.flat())),
    turns: Uint32Array.from(bans.flatMap(([a, p, b]) => [a, node(p), b])),
    areas: { kind: new Uint8Array(), ring: new Uint32Array(1), from: new Uint32Array(1), points: new Float32Array() }, lines: { kind: new Uint8Array(), from: new Uint32Array(1), points: new Float32Array() },
    places: [], streets: [], ...more,
  }
}

/** Streets as on squared paper: `size` blocks of `side` metres. */
export function squares(size: number, side: number): Road[] {
  const out: Road[] = []
  for (let i = 0; i <= size; i++) for (let k = 0; k < size; k++) {
    out.push({ line: [[k * side, i * side], [(k + 1) * side, i * side]], name: `Східна ${i}` })
    out.push({ line: [[i * side, k * side], [i * side, (k + 1) * side]], name: `Північна ${i}` })
  }
  return out
}

export function dice(seed = 1) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
