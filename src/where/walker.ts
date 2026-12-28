import { Flag } from '../map/city'
import type { Point, Roads } from '../map/roads'

/**
 * Knows where a person is after the satellites have gone, from steps and the
 * compass alone. Both lie a little, and the mistake grows with every step. But
 * people walk along streets: three hundred guesses walk with slightly
 * different steps and directions, and those that go through houses die out.
 */
const GUESSES = 300
const STEP = 0.72 // metres

export interface Guess extends Point { spread: number }

export class Walker {
  private x = new Float64Array(GUESSES)
  private y = new Float64Array(GUESSES)
  private stride = new Float64Array(GUESSES)
  private drift = new Float64Array(GUESSES) // the compass is wrong in the same way for a long time
  private weight = new Float64Array(GUESSES).fill(1 / GUESSES)

  constructor(private readonly roads: Roads, private readonly random: () => number = Math.random) {}

  private bell() { return Math.sqrt(-2 * Math.log(1 - this.random())) * Math.cos(2 * Math.PI * this.random()) }

  start(p: Point, spread: number) {
    for (let i = 0; i < GUESSES; i++) {
      this.x[i] = p.x + this.bell() * spread * 0.6
      this.y[i] = p.y + this.bell() * spread * 0.6
      this.stride[i] = STEP * (1 + this.bell() * 0.12)
      this.drift[i] = this.bell() * 0.17
    }
    this.weight.fill(1 / GUESSES)
  }

  /** One step to where the compass shows. */
  step(degrees: number): Guess {
    const to = (degrees * Math.PI) / 180
    let sum = 0
    for (let i = 0; i < GUESSES; i++) {
      this.drift[i]! += this.bell() * 0.012
      const angle = to + this.drift[i]! + this.bell() * 0.06
      const size = this.stride[i]! * (1 + this.bell() * 0.08)
      this.x[i]! += Math.sin(angle) * size
      this.y[i]! += Math.cos(angle) * size
    }
    // The streets around are the same for all the guesses: they are looked up once.
    const near = this.around()
    for (let i = 0; i < GUESSES; i++) sum += this.weight[i]! *= near(this.x[i]!, this.y[i]!)
    if (!(sum > 0)) this.weight.fill(1 / GUESSES)
    else for (let i = 0; i < GUESSES; i++) this.weight[i]! /= sum
    let same = 0
    for (const w of this.weight) same += w * w
    if (1 / same < GUESSES / 2) this.again()
    return this.guess()
  }

  /** How probable a place is: a street is likely, ten metres aside less so. */
  private around(): (x: number, y: number) => number {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
    for (let i = 0; i < GUESSES; i++) {
      x0 = Math.min(x0, this.x[i]!)
      x1 = Math.max(x1, this.x[i]!)
      y0 = Math.min(y0, this.y[i]!)
      y1 = Math.max(y1, this.y[i]!)
    }
    const { from, points, flags } = this.roads.city
    const lines: number[] = []
    for (const e of this.roads.near((x0 + x1) / 2, (y0 + y1) / 2, Math.max(x1 - x0, y1 - y0) / 2 + 30)) {
      if (!(flags[e]! & Flag.foot)) continue
      for (let k = from[e]!; k + 1 < from[e + 1]!; k++) lines.push(points[2 * k]!, points[2 * k + 1]!, points[2 * k + 2]!, points[2 * k + 3]!)
    }
    const list = Float64Array.from(lines)
    return (x, y) => {
      let best = 900
      for (let k = 0; k < list.length; k += 4) {
        const [ax, ay] = [list[k]!, list[k + 1]!]
        const [dx, dy] = [list[k + 2]! - ax, list[k + 3]! - ay]
        const size = dx * dx + dy * dy
        const t = size ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / size)) : 0
        best = Math.min(best, (x - ax - dx * t) ** 2 + (y - ay - dy * t) ** 2)
      }
      // Never zero: there are yards and squares that the map does not know. A
      // step is short, so one step says little.
      return 0.94 + 0.06 * Math.exp(-best / 98)
    }
  }

  /** The weak guesses are replaced with copies of the strong ones. */
  private again() {
    const [x, y, stride, drift] = [this.x.slice(), this.y.slice(), this.stride.slice(), this.drift.slice()]
    let at = this.random() / GUESSES
    let k = 0
    let sum = this.weight[0]!
    for (let i = 0; i < GUESSES; i++, at += 1 / GUESSES) {
      while (sum < at && k < GUESSES - 1) sum += this.weight[++k]!
      this.x[i] = x[k]! + this.bell() * 0.4
      this.y[i] = y[k]! + this.bell() * 0.4
      this.stride[i] = stride[k]! * (1 + this.bell() * 0.01)
      this.drift[i] = drift[k]! + this.bell() * 0.01
    }
    this.weight.fill(1 / GUESSES)
  }

  guess(): Guess {
    let [x, y, s] = [0, 0, 0]
    for (let i = 0; i < GUESSES; i++) {
      x += this.x[i]! * this.weight[i]!
      y += this.y[i]! * this.weight[i]!
    }
    for (let i = 0; i < GUESSES; i++) s += this.weight[i]! * ((this.x[i]! - x) ** 2 + (this.y[i]! - y) ** 2)
    return { x, y, spread: Math.max(6, 1.7 * Math.sqrt(s)) }
  }
}
