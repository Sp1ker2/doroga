import { expect, it } from 'vitest'
import { linkTo, readLink } from './link'

it('a place comes back from its link', () => {
  const link = linkTo('https://x.ua/doroga/#old', { city: 'kryvyi-rih', lat: 47.910483, lon: 33.391783 })
  expect(link).toBe('https://x.ua/doroga/#kryvyi-rih/47.91048/33.39178')
  expect(readLink(new URL(link).hash)).toEqual({ city: 'kryvyi-rih', lat: 47.91048, lon: 33.39178 })
})

it('strange links are not places', () => {
  for (const h of ['', '#', '#kyiv', '#../x/50.1/30.1', '#kyiv/99.1/30.1', '#kyiv/50.1/30.1/1', '#kyiv/50.1/1e5', '#Kyiv/50.1/30.1', '#kyiv/50.1/30.1<b>']) expect(readLink(h), h).toBeNull()
})
