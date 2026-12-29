import { afterEach, expect, test, vi } from 'vitest'
import { Told, url } from './cities'

afterEach(() => vi.unstubAllGlobals())

test('a name of a city leads only to its own file', () => {
  vi.stubGlobal('document', { baseURI: 'https://example.org/doroga/' })
  expect(url('kyiv')).toBe('https://example.org/doroga/cities/kyiv.city')
  for (const bad of ['', '../x', '//other.org/x', 'https://other.org/x?', 'a/b', 'kyiv?x', 'kyiv#', 'Kyiv\n', 'a'.repeat(60)]) expect(() => url(bad), bad).toThrow(Told)
})
