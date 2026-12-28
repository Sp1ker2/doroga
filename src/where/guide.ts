import { pointAt, progress, type Point, type Route, type Step, type Way } from '../map/roads'
import { speech } from '../words'

/** Metres before a turn when the voice speaks. */
const CALLS: Record<Way, number[]> = { car: [500, 200, 45], foot: [60, 14] }

/**
 * Leads along a route: which turn is next, how far it is, what to say. It works
 * with the satellites, with counted steps, and with nothing at all: then a car
 * goes on by its speed, but never farther than the next turn.
 */
export class Guide {
  along = 0
  /** Without the satellites we have come to a turn and wait for the person to say that it is done. */
  waiting = false
  private index = 1
  private said = new Set<string>()
  private lost = 0
  private speed: number
  constructor(readonly route: Route, readonly way: Way) {
    this.speed = Math.min(way === 'car' ? 14 : 1.4, route.length / Math.max(1, route.seconds))
  }

  get next(): Step { return this.route.steps[this.index]! }
  get after(): Step | undefined { return this.route.steps[this.index + 1] }
  get ahead() { return Math.max(0, this.next.at - this.along) }
  get left() { return Math.max(0, this.route.length - this.along) }
  get seconds() { return this.route.seconds * (this.left / Math.max(1, this.route.length)) }
  get place(): Point { return pointAt(this.route, this.along) }
  get finished() { return this.next.turn === 'finish' && this.ahead < (this.way === 'car' ? 25 : 12) }
  /** Which way the route goes here, in degrees from the north. */
  get heading() {
    const [p, q] = [this.place, pointAt(this.route, Math.min(this.route.length, this.along + 12))]
    return (Math.atan2(q.x - p.x, q.y - p.y) * 180) / Math.PI
  }

  /** A new place. Returns false when the person has left the route: time to look for another one. */
  here(p: Point, accuracy: number, seconds = 0): boolean {
    const { along, far } = progress(this.route, p, this.along)
    if (far > Math.max(this.way === 'car' ? 45 : 30, accuracy * 1.5)) return ++this.lost < 3
    this.lost = 0
    this.waiting = false
    if (seconds > 0 && along > this.along) this.speed += (Math.min(40, (along - this.along) / seconds) - this.speed) * 0.3
    this.go(along)
    return true
  }

  /** No news for so many seconds: go on as before, up to the turn. */
  coast(seconds: number) {
    if (this.waiting) return
    const stop = Math.max(this.along, this.next.at - 6)
    const along = this.along + Math.max(this.way === 'car' ? 4 : 0.9, this.speed) * seconds
    this.waiting = along >= stop
    this.go(Math.min(along, stop))
  }

  /** The person says that the turn is behind. */
  passed() {
    this.waiting = false
    this.go(Math.min(this.route.length, this.next.at + 1))
  }

  private go(along: number) {
    this.along = along
    while (this.index < this.route.steps.length - 1 && this.next.at <= along) this.index++
    // A mistake of the satellites may have carried us over a turn: go back.
    while (this.index > 1 && this.route.steps[this.index - 1]!.at > along + 25) this.index--
  }

  /** What to say now. Every phrase is said once. */
  say(): string | null {
    const { ahead, index } = this
    const calls = CALLS[this.way]
    const i = calls.findLastIndex((c) => ahead <= c)
    if (i < 0) return null
    const key = `${index}:${i}`
    if (this.said.has(key)) return null
    for (let k = 0; k <= i; k++) this.said.add(`${index}:${k}`)
    // Far away we warn, near the turn we command.
    const last = i === calls.length - 1
    const then = last && this.after && this.after.turn !== 'finish' && this.next.length < 60 ? `. Потім ${low(speech(this.after, 0))}` : ''
    return speech(this.next, last ? 0 : ahead) + then
  }
}
const low = (s: string) => s[0]!.toLowerCase() + s.slice(1)
