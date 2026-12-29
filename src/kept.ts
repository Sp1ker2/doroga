import type { Point } from './map/roads'
import type { Found } from './map/search'

/** Places of one person in one city. They live in the phone only. */
export interface Kept { home: Found | null; work: Found | null; recent: Found[] }
export type Own = 'home' | 'work'
export const RECENT = 4
const nothing = (): Kept => ({ home: null, work: null, recent: [] })

export const same = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 15

export function visit(kept: Kept, place: Found): Kept {
  if ([kept.home, kept.work].some((p) => p && same(p, place))) return kept
  return { ...kept, recent: [place, ...kept.recent.filter((p) => !same(p, place))].slice(0, RECENT) }
}

/** The second time takes the name away. */
export function name(kept: Kept, own: Own, place: Found): Kept {
  const old = kept[own]
  if (old && same(old, place)) return { ...kept, [own]: null }
  return { ...kept, [own]: place, recent: kept.recent.filter((p) => !same(p, place)) }
}

/** Whatever lies in the storage of the browser, the map must open. */
export function readKept(text: string): Kept {
  const place = (v: unknown): Found | null => {
    const p = v as Found | null
    if (!p || typeof p !== 'object' || typeof p.title !== 'string' || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null
    return { title: p.title, note: typeof p.note === 'string' ? p.note : '', x: p.x, y: p.y }
  }
  try {
    const raw = JSON.parse(text) as Partial<Kept> | null
    const recent = Array.isArray(raw?.recent) ? raw.recent.map(place).filter((p) => p !== null) : []
    return { home: place(raw?.home), work: place(raw?.work), recent: recent.slice(0, RECENT) }
  } catch {
    return nothing()
  }
}
