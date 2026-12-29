import { expect, it } from 'vitest'
import { googleLink, linkTo, readLink } from './link'

it('a place comes back from its link', () => {
  const link = linkTo('https://x.ua/doroga/#old', { city: 'kryvyi-rih', lat: 47.910483, lon: 33.391783 })
  expect(link).toBe('https://x.ua/doroga/#kryvyi-rih/47.91048/33.39178')
  expect(readLink(new URL(link).hash)).toEqual({ city: 'kryvyi-rih', lat: 47.91048, lon: 33.39178 })
})

it('strange links are not places', () => {
  for (const h of ['', '#', '#kyiv', '#../x/50.1/30.1', '#kyiv/99.1/30.1', '#kyiv/50.1/30.1/1', '#kyiv/50.1/1e5', '#Kyiv/50.1/30.1', '#kyiv/50.1/30.1<b>']) expect(readLink(h), h).toBeNull()
})

it('Google is told where to go, but not where we are', () => {
  const [to, by] = [{ lat: 50.45012, lon: 30.52341 }, { lat: 50.4, lon: 30.3 }]
  expect(googleLink(to, null, 'car')).toBe('https://www.google.com/maps/dir/?api=1&destination=50.45012%2C30.52341&travelmode=driving')
  const both = new URL(googleLink(to, by, 'foot'))
  expect(Object.fromEntries(both.searchParams)).toEqual({ api: '1', destination: '50.45012,30.52341', waypoints: '50.40000,30.30000', travelmode: 'walking' })
})
