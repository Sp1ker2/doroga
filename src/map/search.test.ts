import { expect, it } from 'vitest'
import { town, type Road } from '../test/town'
import { Kind, type Place } from './city'
import { Finder } from './search'

const line = (x: number, y: number, name: string): Road[] => Array.from({ length: 5 }, (_, i) => ({ line: [[x + i * 100, y], [x + i * 100 + 100, y]], name }))
const named = (id: number, x: number, y: number, name: string): Place => ({ id, kind: Kind.town, x, y, name, seats: 0, wheels: false })
const city = town([...line(0, 0, 'Садова вулиця'), ...line(9000, 9000, 'Садова вулиця'), ...line(0, 300, 'вулиця Хрещатик'), ...line(0, 600, 'вулиця Петра Сагайдачного'), ...line(9000, 8000, 'вулиця Сагайдачного')], {
  places: [named(0, 200, 100, 'Місто'), named(1, 9200, 9100, 'Село')],
  streets: [{ name: 'Садова вулиця', numbers: ['5'], at: Float32Array.of(9100, 9010) }, { name: 'Садова вулиця', numbers: ['5', '7'], at: Float32Array.of(100, 10, 150, 10) }],
})
const finder = new Finder(city)

it('one name in two villages is two streets, and the near one goes first', () => {
  expect(finder.find('садова 5', { x: 0, y: 0 }).slice(0, 2)).toMatchObject([{ note: 'будинок, Місто, 100 м', x: 100 }, { note: 'будинок, Село, 12,8 км', x: 9100 }])
  expect(finder.find('Садова 5', { x: 9000, y: 9000 })[0]).toMatchObject({ note: 'будинок, Село, 100 м' })
})
it('the full name near by goes before the same word far away', () => {
  expect(finder.find('Сагайдачного', { x: 0, y: 0 }).map((f) => f.title)).toEqual(['вулиця Петра Сагайдачного', 'вулиця Сагайдачного'])
})
it('an unknown house gives at least the street, and says so', () => {
  expect(finder.find('Садова 100', { x: 0, y: 0 })[0]).toMatchObject({ title: 'Садова вулиця', note: expect.stringContaining('такого будинку на карті немає') })
})
it('forgives one letter and Russian spelling', () => {
  for (const text of ['Крещатик', 'хрещятик', 'Хрищатик', 'хрещ']) expect(finder.find(text)[0]?.title, text).toBe('вулиця Хрещатик')
  expect(finder.find('Лісова')).toEqual([])
})
