import { describe, expect, it } from 'vitest'
import { Roads } from '../map/roads'
import { dice, squares, town } from '../test/town'
import { speech } from '../words'
import { Guide } from './guide'
import { Pedometer, heading } from './steps'
import { Trust } from './trust'
import { Walker } from './walker'

const city = { width: 20_000, height: 20_000 }
const fix = (x: number, y: number, s: number, accuracy = 10) => ({ x, y, accuracy, time: s * 1000 })

describe('trust in the satellites', () => {
  it('believes a car, and does not believe a jump to another town', () => {
    const t = new Trust(city)
    for (let s = 0; s < 60; s++) expect(t.judge(fix(1000 + s * 25, 1000, s))).toBe('good')
    expect(t.judge(fix(9000, 9000, 61))).toBe('jump')
    expect(t.judge(fix(-800_000, 300_000, 62))).toBe('far')
    expect(t.judge(fix(NaN, 0, 62))).toBe('far')
    expect(t.last).toMatchObject({ x: 1000 + 59 * 25 })
    expect(t.judge(fix(2600, 1000, 66))).toBe('good') // the truth has come back
  })
  it('asks when the other place is steady, and takes the answer', () => {
    const t = new Trust(city)
    t.judge(fix(1000, 1000, 0))
    const said = Array.from({ length: 20 }, (_, s) => t.judge(fix(8000 + s, 8000, s + 1)))
    expect(said[0]).toBe('jump')
    expect(said.at(-1)).toBe('waiting')
    t.believe()
    expect(t.judge(fix(8030, 8000, 22))).toBe('good')
  })
  it('a place that jumps all the time is never asked about', () => {
    const t = new Trust(city)
    const random = dice(2)
    t.judge(fix(1000, 1000, 0))
    for (let s = 1; s < 60; s++) expect(t.judge(fix(6000 + random() * 9000, 6000 + random() * 9000, s))).toBe('jump')
  })
  it('after a long silence one may be far', () => {
    const t = new Trust(city)
    t.judge(fix(1000, 1000, 0))
    expect(t.judge(fix(4000, 1000, 600))).toBe('good')
    expect(t.judge(fix(4000, 1000, 601, 900))).toBe('rough')
  })
})

describe('steps', () => {
  it('counts steps and nothing else', () => {
    const feet = new Pedometer()
    let steps = 0
    // Fifty steps, two in a second, as a phone in a hand feels them.
    for (let t = 0; t < 25_000; t += 16) if (feet.feel(9.81 + 2.6 * Math.sin((2 * Math.PI * t) / 500) + 0.3 * Math.sin(t), t)) steps++
    expect(steps).toBeGreaterThanOrEqual(46)
    expect(steps).toBeLessThanOrEqual(50)
    const still = new Pedometer()
    for (let t = 0; t < 20_000; t += 16) expect(still.feel(9.81 + 0.25 * Math.sin(t / 40), t)).toBe(false)
  })
  it('reads the compass of both kinds of phones', () => {
    expect(heading({ alpha: null, beta: 0, gamma: 0, webkitCompassHeading: 90 }, 0)).toBe(90)
    expect(heading({ alpha: 270, beta: 10, gamma: 0, absolute: true }, 0)).toBe(90)
    expect(heading({ alpha: 270, beta: 85, gamma: 0, absolute: true }, 0)).toBeCloseTo(90) // held upright
    expect(heading({ alpha: 10, beta: 0, gamma: 0, absolute: false }, 0)).toBeNull() // from nowhere: useless
  })
})

it('walks blind for a kilometre and stays near the truth', () => {
  const roads = new Roads(town(squares(12, 100)))
  // A compass that is ten degrees wrong, and steps shorter than usual.
  const errors: number[] = []
  const simple: number[] = []
  for (let seed = 1; seed <= 6; seed++) {
    const random = dice(seed)
    const walker = new Walker(roads, random)
    walker.start({ x: 100, y: 100 }, 10)
    let [x, y, px, py] = [100, 100, 100, 100]
    let last = { x: 0, y: 0, spread: 0 }
    for (const [angle, metres] of [[0, 300], [90, 300], [0, 200], [90, 200]] as const) {
      for (let done = 0; done < metres; done += 0.66) {
        const a = (angle * Math.PI) / 180
        x += Math.sin(a) * 0.66
        y += Math.cos(a) * 0.66
        const shown = angle + 10 + (random() - 0.5) * 16
        px += Math.sin((shown * Math.PI) / 180) * 0.72
        py += Math.cos((shown * Math.PI) / 180) * 0.72
        last = walker.step(shown)
      }
    }
    errors.push(Math.hypot(last.x - x, last.y - y))
    simple.push(Math.hypot(px - x, py - y))
  }
  const middle = (l: number[]) => l.sort((a, b) => a - b)[3]!
  expect(middle(simple)).toBeGreaterThan(120) // steps and compass without the map
  expect(middle(errors)).toBeLessThan(60)
}, 30_000)

describe('the guide', () => {
  const roads = new Roads(town(squares(10, 100)))
  const route = roads.route({ x: 0, y: 0 }, { x: 600, y: 550 }, 'car')!
  it('speaks before every turn, once, and at the end', () => {
    const g = new Guide(route, 'car')
    const said: string[] = []
    for (let m = 0; m <= route.length; m += 10) {
      g.here({ x: Math.min(600, m), y: Math.max(0, m - 600) }, 8, 1)
      const s = g.say()
      if (s) said.push(s)
    }
    expect(said).toEqual(['Через 500 метрів поверніть ліворуч, Північна 6', 'Через 200 метрів поверніть ліворуч, Північна 6', 'Поверніть ліворуч, Північна 6', 'Через 500 метрів ви приїдете на місце', 'Через 200 метрів ви приїдете на місце', 'Ви на місці'])
    expect(g.finished).toBe(true)
  })
  it('without the satellites goes on, but never past a turn', () => {
    const g = new Guide(route, 'car')
    g.here({ x: 100, y: 0 }, 8, 1)
    for (let s = 0; s < 300; s++) g.coast(1)
    expect(g.waiting).toBe(true)
    expect(g.next.turn).toBe('left')
    expect(g.along).toBeLessThan(600)
    g.passed()
    expect(g.next.turn).toBe('finish')
    expect(g.waiting).toBe(false)
  })
  it('notices that we have left the route, but not at the first mistake', () => {
    const g = new Guide(route, 'car')
    expect([1, 2, 3].map(() => g.here({ x: 200, y: 300 }, 8, 1))).toEqual([true, true, false])
    const h = new Guide(route, 'car')
    expect([1, 2, 3, 4].every(() => h.here({ x: 200, y: 60 }, 80, 1))).toBe(true) // the place itself is not exact
  })
  it('counts metres in Ukrainian', () => {
    expect([1, 200, 1000, 1500, 3000].map((m) => speech({ turn: 'right', street: '', length: 0, at: 0 }, m))).toEqual(['Поверніть праворуч', 'Через 200 метрів поверніть праворуч', 'Через 1 кілометр поверніть праворуч', 'Через 1,5 кілометра поверніть праворуч', 'Через 3 кілометри поверніть праворуч'])
  })
})
