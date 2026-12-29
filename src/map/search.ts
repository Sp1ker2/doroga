import { distance } from '../words'
import { Kind, type City, type Place } from './city'
import type { Point } from './roads'

export interface Found { title: string; note: string; x: number; y: number }

// As simple() writes them.
const KINDS = 'вуліця|вул|проспект|просп|пр|бульвар|бульв|площа|пл|провулок|пров|узвіз|шосе|набережна|уліца|ул|переулок|площадь'
const simple = (s: string) => s.toLowerCase().replace(/[’'`ʼ"«».]/g, '').replace(/[ёє]/g, 'е').replace(/[иіїы]/g, 'і').replace(/ґ/g, 'г').replace(/[,/\\-]+/g, ' ').replace(/\s+/g, ' ').trim()
const kindWord = new RegExp(`(^| )(${KINDS})(?= |$)`, 'g')
const bare = (s: string) => simple(s).replace(kindWord, ' ').replace(/\s+/g, ' ').trim()

interface Street { name: string; key: string; x: number; y: number; weight: number; house: number; edges: number[]; town: string }

/** Streets, houses, crossings and places by a few letters. */
export class Finder {
  private readonly streets: Street[] = []
  private readonly places: { key: string; at: number }[]
  private readonly towns: Place[]

  constructor(private readonly city: City) {
    this.towns = city.places.filter((p) => p.kind === Kind.town)
    const all = new Map<number, number[]>()
    city.name.forEach((name, e) => { if (name) all.set(name, [...(all.get(name) ?? []), e]) })
    const houses = new Map<string, number[]>()
    city.streets.forEach((s, i) => houses.set(s.name, [...(houses.get(s.name) ?? []), i]))
    const middle = (e: number) => 2 * ((city.from[e]! + city.from[e + 1]! - 1) >> 1)
    for (const [id, every] of all) {
      const [name, mine] = [city.names[id]!, houses.get(city.names[id]!) ?? []]
      houses.delete(name)
      const free = new Set(mine)
      for (const edges of groups(every, (e) => [city.points[middle(e)]!, city.points[middle(e) + 1]!])) {
        // Shown in the middle of the street and not at its end.
        const k = middle(edges[edges.length >> 1]!)
        const [x, y] = [city.points[k]!, city.points[k + 1]!]
        const weight = edges.reduce((sum, e) => sum + city.length[e]! * (city.kind[e]! < 8 ? 1 : 0.1), 0)
        // The houses that stand on this very street and not on one of the same name in a village.
        const near = (i: number) => {
          const at = city.streets[i]!.at
          return edges.reduce((best, e) => Math.min(best, Math.hypot(city.points[middle(e)]! - at[0]!, city.points[middle(e) + 1]! - at[1]!)), Infinity)
        }
        const house = mine.map((i) => [near(i), i] as const).sort((p, q) => p[0] - q[0])[0]
        if (house && house[0] < 1500) free.delete(house[1])
        this.streets.push({ name, key: bare(name), x, y, weight, edges, house: house && house[0] < 1500 ? house[1] : -1, town: this.town(x, y) })
      }
      for (const i of free) this.alone(name, i)
    }
    for (const [name, list] of houses) for (const i of list) this.alone(name, i)
    this.places = city.places.flatMap((p, at) => (p.name && p.kind !== Kind.town ? [{ key: simple(p.name), at }] : []))
  }

  private alone(name: string, house: number) {
    const { at } = this.city.streets[house]!
    this.streets.push({ name, key: bare(name), x: at[0]!, y: at[1]!, weight: 0, house, edges: [], town: this.town(at[0]!, at[1]!) })
  }

  /** The district or the village around. */
  private town(x: number, y: number): string {
    let [best, name] = [6000, '']
    for (const t of this.towns) {
      const d = Math.hypot(t.x - x, t.y - y)
      if (d < best) [best, name] = [d, t.name]
    }
    return name
  }

  /** How well a name begins with what was typed: every word must be there. */
  private suits(key: string, words: string[], roughly = false): number {
    const parts = key.split(' ')
    let sum = 0
    for (const w of words) {
      const i = parts.findIndex((p) => p.startsWith(w) || (roughly && w.length > 4 && almost(p, w)))
      if (i < 0) return 0
      sum += (parts[i] === w ? 3 : 2) + (i === 0 ? 0.5 : 0)
    }
    return sum / words.length + (parts.length === words.length ? 0.5 : 0) // the whole name, and not the beginning of a longer one
  }

  private like(words: string[], me: Point): Street[] {
    if (!words.length) return []
    const all = (roughly: boolean) => this.streets.map((s) => ({ s, v: this.suits(s.key, words, roughly) })).filter((r) => r.v > 0)
    let found = all(false)
    if (!found.length) found = all(true) // a letter is wrong, or it is written in Russian
    // People mean the street that is near, and rather a long one. A better match is worth some kilometres, but not a
    // trip to a village: "Сагайдачного" is "Петра Сагайдачного" of this city.
    const price = ({ s, v }: { s: Street; v: number }) => Math.hypot(s.x - me.x, s.y - me.y) - Math.min(3000, s.weight) - v * 2500
    return found.sort((p, q) => price(p) - price(q)).map((r) => r.s)
  }

  find(text: string, near: Point | null = null, limit = 8): Found[] {
    const me = near ?? { x: this.city.width / 2, y: this.city.height / 2 }
    const where = (kind: string, p: Point, town = '') => [kind, town, near ? distance(Math.hypot(p.x - near.x, p.y - near.y)) : ''].filter(Boolean).join(', ')
    const words = bare(text).split(' ').filter(Boolean)
    if (!words.length) return []
    const out: Found[] = []
    // "Хрещатик 22": the last word with a digit is the house.
    const last = words.at(-1)!
    if (words.length > 1 && /^\d/.test(last)) {
      const number = last.toUpperCase()
      const streets = this.like(words.slice(0, -1), me).slice(0, 8)
      const houses: (Found & { o: number })[] = []
      for (const s of streets) {
        const street = this.city.streets[s.house]
        if (!street) continue
        const order = (n: string) => (n === number ? 0 : n.startsWith(number) && !/^\d/.test(n.slice(number.length)) ? 1 : n.startsWith(number) ? 2 : 9)
        street.numbers.map((n, i) => ({ n, i, o: order(n) })).filter((h) => h.o < 9).sort((p, q) => p.o - q.o || p.i - q.i).slice(0, 3)
          .forEach(({ n, i, o }) => { const p = { x: street.at[2 * i]!, y: street.at[2 * i + 1]! }; houses.push({ o, title: `${s.name}, ${n}`, note: where('будинок', p, s.town), ...p }) })
      }
      // "22-А" here is rather meant than "22" in another town.
      const price = (h: Found & { o: number }) => Math.hypot(h.x - me.x, h.y - me.y) + [0, 1500, 6000][h.o]!
      out.push(...houses.sort((p, q) => price(p) - price(q)).slice(0, limit - 2).map(({ o: _, ...f }) => f))
      if (!out.length) for (const s of streets.slice(0, 4)) out.push({ title: s.name, note: where('такого будинку на карті немає, лише вулиця', s, s.town), x: s.x, y: s.y })
    }
    for (const s of this.like(words, me).slice(0, limit)) out.push({ title: s.name, note: where('вулиця', s, s.town), x: s.x, y: s.y })
    // "Сумська Жон Мироносиць": two streets give their crossing.
    if (words.filter((w) => /\p{L}/u.test(w)).length > 1) for (let k = 1; k < words.length && out.length < limit; k++) out.push(...this.crossing(words.slice(0, k), words.slice(k), me, where))
    const plain = simple(text).split(' ')
    this.places.map((p) => ({ p, v: this.suits(p.key, plain) })).filter((r) => r.v > 0).sort((p, q) => q.v - p.v || this.far(p.p.at, me) - this.far(q.p.at, me)).slice(0, 4)
      .forEach(({ p }) => { const place = this.city.places[p.at]!; out.push({ title: place.name, note: where(placeName[place.kind]!, place), x: place.x, y: place.y }) })
    return out.slice(0, limit)
  }

  private far(at: number, me: Point) { return Math.hypot(this.city.places[at]!.x - me.x, this.city.places[at]!.y - me.y) }

  private crossing(one: string[], two: string[], me: Point, where: (kind: string, p: Point, town: string) => string): Found[] {
    if (![one, two].every((l) => l.some((w) => /\p{L}/u.test(w)))) return []
    const { a, b, nodes } = this.city
    const out: Found[] = []
    for (const s of this.like(one, me).slice(0, 6)) for (const t of this.like(two, me).slice(0, 6)) {
      if (s === t) continue
      const ends = new Set(s.edges.flatMap((e) => [a[e]!, b[e]!]))
      const node = t.edges.flatMap((e) => [a[e]!, b[e]!]).find((n) => ends.has(n))
      if (node === undefined) continue
      const p = { x: nodes[2 * node]!, y: nodes[2 * node + 1]! }
      out.push({ title: `${s.name} / ${t.name}`, note: where('перехрестя', p, s.town), ...p })
    }
    return out
  }

  /** What a person would say about a place: the nearest house or street. */
  name(x: number, y: number, near: (far: number) => number[]): string {
    let [best, name] = [60, '']
    for (const s of this.city.streets) for (let i = 0; i < s.numbers.length; i++) {
      const d = Math.abs(s.at[2 * i]! - x) + Math.abs(s.at[2 * i + 1]! - y)
      if (d < best) [best, name] = [d, `${s.name}, ${s.numbers[i]}`]
    }
    return name || near(120).map((e) => this.city.names[this.city.name[e]!]!).find(Boolean) || ''
  }
}

export const placeName = ['укриття', 'метро', 'підземний паркінг', 'аптека', 'лікарня', 'питна вода', 'заправка', 'пункт незламності']

/** Things of one name that are far from each other: every village has its Садова. */
function groups(items: number[], at: (i: number) => [number, number]): number[][] {
  const cells = new Map<string, number[]>()
  for (const i of items) {
    const key = at(i).map((v) => Math.floor(v / 700)).join()
    cells.set(key, [...(cells.get(key) ?? []), i])
  }
  const out: number[][] = []
  for (const key of cells.keys()) {
    const [found, queue] = [[] as number[], [key]]
    while (queue.length) {
      const k = queue.pop()!
      const list = cells.get(k)
      if (!list) continue
      cells.delete(k)
      found.push(...list)
      const [x, y] = k.split(',').map(Number) as [number, number]
      for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) queue.push(`${x + dx},${y + dy}`)
    }
    if (found.length) out.push(found)
  }
  return out
}

/** The beginning of a word with one letter wrong, missing or extra. */
function almost(word: string, typed: string): boolean {
  for (const size of [typed.length - 1, typed.length, typed.length + 1]) {
    const part = word.slice(0, size)
    let [i, j] = [0, 0]
    while (i < part.length && part[i] === typed[i]) i++
    while (j < Math.min(part.length, typed.length) - i && part.at(-1 - j) === typed.at(-1 - j)) j++
    if (Math.max(part.length, typed.length) - i - j <= 1) return true
  }
  return false
}
