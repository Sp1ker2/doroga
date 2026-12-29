/** A place in a link stands after "#": browsers do not send this part to any server. */
export interface Spot { city: string; lat: number; lon: number }

export const linkTo = (page: string, s: Spot) => `${page.split('#')[0]}#${s.city}/${s.lat.toFixed(5)}/${s.lon.toFixed(5)}`

/** A link comes from anybody: only a place in Ukraine and a name of a file are taken from it. */
export function readLink(hash: string): Spot | null {
  const m = /^#([a-z][a-z-]{1,40})\/(\d{2}\.\d{1,8})\/(\d{2}\.\d{1,8})$/.exec(hash)
  if (!m) return null
  const [lat, lon] = [Number(m[2]), Number(m[3])]
  return lat > 44 && lat < 53 && lon > 22 && lon < 41 ? { city: m[1]!, lat, lon } : null
}

interface Place { lat: number; lon: number }
/** The same way in Google Maps, for the days when the satellites and the internet work. It is told where to go, but not where we are. */
export function googleLink(to: Place, by: Place | null, way: 'car' | 'foot'): string {
  const at = (p: Place) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`
  const url = new URL('https://www.google.com/maps/dir/?api=1')
  url.searchParams.set('destination', at(to))
  if (by) url.searchParams.set('waypoints', at(by))
  url.searchParams.set('travelmode', way === 'car' ? 'driving' : 'walking')
  return url.href
}
