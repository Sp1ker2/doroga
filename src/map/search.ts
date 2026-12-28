import type { City } from './city'

export interface Found { title: string; note: string; x: number; y: number }

const KINDS = 'вулиця|вул|проспект|просп|пр|бульвар|бульв|площа|пл|провулок|пров|узвіз|шосе|набережна|улица|ул|переулок|площадь'
const simple = (s: string) => s.toLowerCase().replace(/[’'`ʼ"«».]/g, '').replace(/ё/g, 'е').replace(/[,/\\-]+/g, ' ').replace(/\s+/g, ' ').trim()
const kindWord = new RegExp(`(^| )(${KINDS})(?= |$)`, 'g')
const bare = (s: string) => simple(s).replace(kindWord, ' ').replace(/\s+/g, ' ').trim()

interface Street { name: string; key: string; x: number; y: number; weight: number; house: number; edges: number[] }

/** Streets, houses, crossings and places by a few letters. */
export class Finder {
  private readonly streets: Street[] = []
  private readonly places: { key: string; at: number }[]

  constructor(private readonly city: City) {
    const all = new Map<number, Street>()
    city.name.forEach((name, e) => {
      if (!name) return
      const k = city.from[e]!
      let s = all.get(name)
      if (!s) all.set(name, (s = { name: city.names[name]!, key: bare(city.names[name]!), x: city.points[2 * k]!, y: city.points[2 * k + 1]!, weight: 0, house: -1, edges: [] }))
      s.edges.push(e)
      s.weight += city.length[e]! * (city.kind[e]! < 8 ? 1 : 0.1)
    })
    const houses = new Map(city.streets.map((s, i) => [s.name, i]))
    for (const s of all.values()) {
      // Shown in the middle of the street and not at its end.
      const k = city.from[s.edges[s.edges.length >> 1]!]!
      Object.assign(s, { x: city.points[2 * k], y: city.points[2 * k + 1], house: houses.get(s.name) ?? -1 })
      houses.delete(s.name)
      this.streets.push(s)
    }
    for (const [name, house] of houses) this.streets.push({ name, key: bare(name), x: city.streets[house]!.at[0]!, y: city.streets[house]!.at[1]!, weight: 0, house, edges: [] })
    this.places = city.places.flatMap((p, at) => (p.name ? [{ key: simple(p.name), at }] : []))
  }

  /** How well a name begins with what was typed: every word must be there. */
  private suits(key: string, words: string[]): number {
    const parts = key.split(' ')
    let sum = 0
    for (const w of words) {
      const i = parts.findIndex((p) => p.startsWith(w))
      if (i < 0) return 0
      sum += (parts[i] === w ? 3 : 2) + (i === 0 ? 0.5 : 0)
    }
    return sum / words.length
  }

  private like(words: string[]): Street[] {
    if (!words.length) return []
    return this.streets
      .map((s) => ({ s, v: this.suits(s.key, words) }))
      .filter((r) => r.v > 0)
      .sort((p, q) => q.v - p.v || q.s.weight - p.s.weight)
      .map((r) => r.s)
  }

  find(text: string, limit = 8): Found[] {
    const words = bare(text).split(' ').filter(Boolean)
    if (!words.length) return []
    const out: Found[] = []
    // "Хрещатик 22": the last word with a digit is the house.
    const last = words.at(-1)!
    if (words.length > 1 && /^\d/.test(last)) {
      const number = last.toUpperCase()
      for (const s of this.like(words.slice(0, -1)).slice(0, 5)) {
        const street = this.city.streets[s.house]
        if (!street) continue
        const order = (n: string) => (n === number ? 0 : n.startsWith(number) && !/^\d/.test(n.slice(number.length)) ? 1 : n.startsWith(number) ? 2 : 9)
        street.numbers.map((n, i) => ({ n, i, o: order(n) })).filter((h) => h.o < 9).sort((p, q) => p.o - q.o || p.i - q.i).slice(0, 3)
          .forEach(({ n, i }) => out.push({ title: `${s.name}, ${n}`, note: 'будинок', x: street.at[2 * i]!, y: street.at[2 * i + 1]! }))
      }
    }
    for (const s of this.like(words).slice(0, limit)) out.push({ title: s.name, note: 'вулиця', x: s.x, y: s.y })
    // "Сумська Жон Мироносиць": two streets give their crossing.
    if (words.filter((w) => /\p{L}/u.test(w)).length > 1) for (let k = 1; k < words.length && out.length < limit; k++) out.push(...this.crossing(words.slice(0, k), words.slice(k)))
    const plain = simple(text).split(' ')
    this.places.map((p) => ({ p, v: this.suits(p.key, plain) })).filter((r) => r.v > 0).sort((p, q) => q.v - p.v).slice(0, 4)
      .forEach(({ p }) => { const place = this.city.places[p.at]!; out.push({ title: place.name, note: placeName[place.kind]!, x: place.x, y: place.y }) })
    return out.slice(0, limit)
  }

  private crossing(one: string[], two: string[]): Found[] {
    if (![one, two].every((l) => l.some((w) => /\p{L}/u.test(w)))) return []
    const { a, b, nodes } = this.city
    const out: Found[] = []
    for (const s of this.like(one).slice(0, 3)) for (const t of this.like(two).slice(0, 3)) {
      if (s === t) continue
      const ends = new Set(s.edges.flatMap((e) => [a[e]!, b[e]!]))
      const node = t.edges.flatMap((e) => [a[e]!, b[e]!]).find((n) => ends.has(n))
      if (node !== undefined) out.push({ title: `${s.name} / ${t.name}`, note: 'перехрестя', x: nodes[2 * node]!, y: nodes[2 * node + 1]! })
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
