import { expect, it } from 'vitest'
import { name, readKept, visit, type Kept } from './kept'

const at = (title: string, x: number) => ({ title, note: '', x, y: 0 })
const empty: Kept = { home: null, work: null, recent: [] }

it('the last places go first, without doubles, and not too many', () => {
  let k = empty
  for (const [t, x] of [['a', 0], ['b', 100], ['a', 4], ['c', 200], ['d', 300], ['e', 400]] as const) k = visit(k, at(t, x))
  expect(k.recent.map((p) => p.title)).toEqual(['e', 'd', 'c', 'a'])
})

it('home is not repeated among the last places, the second time forgets it', () => {
  let k = name(visit(empty, at('a', 0)), 'home', at('a', 0))
  expect([k.home?.title, k.recent.length]).toEqual(['a', 0])
  expect(visit(k, at('a', 3)).recent).toEqual([])
  k = name(k, 'home', at('b', 500))
  expect(k.home?.title).toBe('b')
  expect(name(k, 'home', at('b', 500)).home).toBeNull()
})

it('a broken storage is an empty one', () => {
  for (const t of ['', 'null', '7', '{', '{"home":5,"recent":{}}', '{"home":{"title":"x","x":"1","y":2},"recent":[null,{"title":1}]}']) expect(readKept(t)).toEqual(empty)
  expect(readKept(JSON.stringify(visit(empty, at('a', 1)))).recent).toEqual([at('a', 1)])
})
