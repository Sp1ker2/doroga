import { describe, expect, it } from 'vitest'
import { dice, squares, town, type Road } from '../test/town'
import { Flag, Kind, type Place } from './city'
import { pointAt, progress, Roads } from './roads'

const turns = (r: { steps: { turn: string }[] } | null) => r?.steps.map((s) => s.turn)
const place = (id: number, x: number, y: number, kind: number = Kind.shelter): Place => ({ id, kind, x, y, name: `№${id}`, seats: 0, wheels: false })

describe('routes', () => {
  it('says left and right as a person who goes there', () => {
    const roads = new Roads(town(squares(4, 100)))
    // East, then north: to the left.
    const left = roads.route({ x: 50, y: 0 }, { x: 200, y: 150 }, 'foot')!
    expect(turns(left)).toEqual(['start', 'left', 'finish'])
    expect(left.steps[1]).toMatchObject({ street: 'Північна 2', at: 150, length: 150 })
    expect(turns(roads.route({ x: 350, y: 0 }, { x: 200, y: 150 }, 'foot'))).toEqual(['start', 'right', 'finish'])
    expect(turns(roads.route({ x: 200, y: 350 }, { x: 350, y: 200 }, 'car'))).toEqual(['start', 'left', 'finish'])
    expect(left.length).toBeCloseTo(300)
  })

  it('obeys one-way streets and bans on turns', () => {
    const one: Road[] = [
      { line: [[0, 0], [100, 0]], name: 'А' }, { line: [[100, 0], [200, 0]], name: 'А' },
      { line: [[100, 0], [100, 100]], name: 'Б' }, { line: [[200, 0], [200, 100]], name: 'В' }, { line: [[200, 100], [100, 100]], name: 'Г' },
    ]
    const free = new Roads(town(one)).route({ x: 10, y: 0 }, { x: 100, y: 95 }, 'car')!
    expect(free.length).toBeCloseTo(185)
    const ban = new Roads(town(one, {}, [[0, [100, 0], 2]]))
    const round = ban.route({ x: 10, y: 0 }, { x: 100, y: 95 }, 'car')!
    expect(round.length).toBeCloseTo(395)
    expect(turns(round)).toEqual(['start', 'left', 'left', 'left', 'finish'])
    expect(ban.route({ x: 10, y: 0 }, { x: 100, y: 95 }, 'foot')!.length).toBeCloseTo(185) // signs for cars are not for people
    one[2]!.flags = Flag.foot | Flag.back // only towards us
    expect(new Roads(town(one)).route({ x: 10, y: 0 }, { x: 100, y: 5 }, 'car')!.length).toBeCloseTo(485)
  })

  it('says which way to keep where the road forks', () => {
    // A highway to the east, and a way off it that leaves almost straight on.
    const c: Road[] = [
      { line: [[0, 100], [300, 100]], name: 'Кільцева', kind: 1 }, { line: [[300, 100], [900, 100]], name: 'Кільцева', kind: 1 },
      { line: [[300, 100], [400, 85], [600, 40]], kind: 1 }, { line: [[600, 40], [600, 0]], name: 'Бічна' }, { line: [[600, 40], [700, 40]], name: 'Інша' },
    ]
    const roads = new Roads(town(c))
    const off = roads.route({ x: 10, y: 100 }, { x: 600, y: 5 }, 'car')!
    expect(turns(off)).toEqual(['start', 'slight-right', 'right', 'finish'])
    expect(off.steps[1]!.at).toBeCloseTo(290)
    expect(turns(roads.route({ x: 10, y: 100 }, { x: 890, y: 100 }, 'car'))).toEqual(['start', 'finish']) // the street itself goes on
    c[1]!.name = 'Нова' // now nothing says which of the two is the road
    expect(turns(new Roads(town(c)).route({ x: 10, y: 100 }, { x: 890, y: 100 }, 'car'))).toEqual(['start', 'slight-left', 'finish'])
  })

  it('a wide junction is one turn', () => {
    // An avenue of two one-way halves 20 metres apart.
    const c: Road[] = [
      { line: [[0, 0], [200, 0]], name: 'Мала' }, { line: [[200, 0], [220, 0]] }, { line: [[220, 0], [400, 0]], name: 'Мала' },
      { line: [[200, 300], [200, 0]], name: 'Проспект', flags: Flag.forward }, { line: [[200, 0], [200, -300]], name: 'Проспект', flags: Flag.forward },
      { line: [[220, -300], [220, 0]], name: 'Проспект', flags: Flag.forward }, { line: [[220, 0], [220, 300]], name: 'Проспект', flags: Flag.forward },
    ]
    const roads = new Roads(town(c))
    const back = roads.route({ x: 200, y: 200 }, { x: 220, y: 200 }, 'car')!
    expect(turns(back)).toEqual(['start', 'back', 'finish'])
    expect(back.steps[1]).toMatchObject({ street: 'Проспект', at: 200 })
    c[1]!.line = [[200, 0], [208, -8], [220, 0]] // crooked, as they are in life
    expect(turns(new Roads(town(c)).route({ x: 10, y: 0 }, { x: 220, y: 200 }, 'car'))).toEqual(['start', 'left', 'finish'])
  })

  it('a car does not turn round for nothing, and says so when it must', () => {
    const roads = new Roads(town(squares(4, 100)))
    const east = Math.PI / 2
    expect(turns(roads.route({ x: 150, y: 0 }, { x: 10, y: 0 }, 'car'))).toEqual(['start', 'finish'])
    const round = roads.route({ x: 150, y: 0 }, { x: 10, y: 0 }, 'car', east)!
    expect(round.steps[0]!.turn).toBe('start')
    expect(round.length).toBeCloseTo(50 + 100 + 100 + 100 + 90)
    const street = new Roads(town([{ line: [[0, 0], [3000, 0]], name: 'Довга' }]))
    expect(turns(street.route({ x: 150, y: 0 }, { x: 10, y: 0 }, 'car', east))).toEqual(['back', 'finish'])
    expect(turns(street.route({ x: 150, y: 0 }, { x: 10, y: 0 }, 'car', -east))).toEqual(['start', 'finish'])
    expect(turns(street.route({ x: 150, y: 0 }, { x: 10, y: 0 }, 'foot', east))).toEqual(['back', 'finish'])
  })

  it('goes round the ring and counts the exits', () => {
    const ring = Flag.forward | Flag.round
    const c: Road[] = [
      { line: [[100, 0], [100, 80]], name: 'Південна' },
      { line: [[100, 80], [120, 100]], flags: ring }, { line: [[120, 100], [100, 120]], flags: ring }, { line: [[100, 120], [80, 100]], flags: ring }, { line: [[80, 100], [100, 80]], flags: ring },
      { line: [[120, 100], [200, 100]], name: 'Східна' }, { line: [[100, 120], [100, 200]], name: 'Північна' }, { line: [[80, 100], [0, 100]], name: 'Західна' },
    ]
    const r = new Roads(town(c)).route({ x: 100, y: 10 }, { x: 10, y: 100 }, 'car')!
    expect(r.steps.find((s) => s.turn === 'round')).toMatchObject({ exit: 3, street: 'Західна' })
  })

  it('is the best of all: compared with a search that tries everything', () => {
    const random = dice(7)
    const roads: Road[] = squares(5, 100).filter(() => random() > 0.25).map((r) => ({ ...r, flags: [7, 7, 3, 5][Math.floor(random() * 4)]!, kind: [2, 5, 5, 6][Math.floor(random() * 4)]! }))
    const city = town(roads)
    const engine = new Roads(city, 0) // turns cost nothing here
    const n = city.nodes.length / 2
    const pace = (e: number) => ([1, 1, 1.25, 1, 1, 1, 1.02][city.kind[e]!]! / 1.3)
    let checked = 0
    for (let k = 0; k < 60; k++) {
      const [s, t] = [Math.floor(random() * n), Math.floor(random() * n)]
      const cost = new Float64Array(n).fill(Infinity)
      cost[s] = 0
      for (let i = 0; i < n; i++) for (let e = 0; e < city.a.length; e++) {
        const w = city.length[e]! * pace(e)
        cost[city.b[e]!] = Math.min(cost[city.b[e]!]!, cost[city.a[e]!]! + w)
        cost[city.a[e]!] = Math.min(cost[city.a[e]!]!, cost[city.b[e]!]! + w)
      }
      const at = (i: number) => ({ x: city.nodes[2 * i]!, y: city.nodes[2 * i + 1]! })
      const r = engine.route(at(s), at(t), 'foot')
      if (cost[t] === Infinity) expect(r).toBeNull()
      else {
        // The price of the way that was found, counted again from its line.
        let sum = 0
        for (let i = 0; i + 1 < (r?.along.length ?? 0); i++) {
          const m = { x: (r!.points[2 * i]! + r!.points[2 * i + 2]!) / 2, y: (r!.points[2 * i + 1]! + r!.points[2 * i + 3]!) / 2 }
          sum += (r!.along[i + 1]! - r!.along[i]!) * pace(engine.snap(m, 'foot')!.edge)
        }
        expect(sum).toBeCloseTo(cost[t]!, 1)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(30)
  })
})

describe('shelters', () => {
  it('the nearest by the way, not by the straight line', () => {
    // A river between us and the first one: the bridge is far.
    const roads: Road[] = [{ line: [[0, 0], [500, 0]] }, { line: [[500, 0], [500, 60]] }, { line: [[500, 60], [0, 60]] }]
    const engine = new Roads(town(roads, { places: [place(0, 20, 62), place(1, 220, 5), place(2, 480, 3)] }))
    const found = engine.hide({ x: 20, y: 0 }, 3)
    expect(found.map((f) => f.place.id)).toEqual([1, 2, 0])
    expect(found[0]!.route.length).toBeCloseTo(200)
  })
  it('counts the way from the road to the door', () => {
    const engine = new Roads(town([{ line: [[0, 0], [500, 0]] }], { places: [place(0, 200, 80)] }))
    const { route } = engine.hide({ x: 0, y: 0 }, 1)[0]!
    expect(route.length).toBeCloseTo(280)
    expect(route.steps).toMatchObject([{ turn: 'start' }, { turn: 'left', at: 200 }, { turn: 'finish', at: 280 }])
  })
  it('six doors of one station are one shelter', () => {
    const doors = [0, 1, 2].map((i) => ({ ...place(i, 100 + i * 30, 5, Kind.metro), name: 'Лісова' }))
    const engine = new Roads(town([{ line: [[0, 0], [500, 0]] }], { places: [...doors, place(3, 400, 5)] }))
    expect(engine.hide({ x: 0, y: 0 }, 3).map((f) => f.place.id)).toEqual([0, 3])
  })
  it('finds all of them in the right order', () => {
    const random = dice(3)
    const places = Array.from({ length: 40 }, (_, i) => place(i, random() * 900, random() * 900))
    const engine = new Roads(town(squares(9, 100), { places }), 0)
    for (let k = 0; k < 20; k++) {
      const me = { x: random() * 900, y: random() * 900 }
      const long = (p: Place) => { const far = engine.snap(p, 'foot')!.far; return engine.route(me, p, 'foot')!.length + far * (far > 12 ? 0.3 : 1.3) }
      const want = places.map(long).sort((a, b) => a - b)[0]!
      expect(long(engine.hide(me, 3)[0]!.place)).toBeCloseTo(want, 1)
    }
  })
  it('says nothing when there is nowhere to go', () => {
    expect(new Roads(town([{ line: [[0, 0], [50, 0]] }])).hide({ x: 5, y: 5 }, 3)).toEqual([])
  })
})

it('a place on the way does not jump to where the way comes back', () => {
  const r = new Roads(town([{ line: [[0, 0], [300, 0], [300, 10], [0, 10]] }])).route({ x: 0, y: 0 }, { x: 0, y: 10 }, 'foot')!
  expect(progress(r, { x: 100, y: 6 }, 90).along).toBeCloseTo(100)
  expect(progress(r, { x: 100, y: 4 }, 520).along).toBeCloseTo(510)
  expect(pointAt(r, 305)).toEqual({ x: 300, y: 5 })
})
