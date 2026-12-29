import { pointAt, progress, type Point, type Route, type Step, type Way } from '../map/roads'
import { speech } from '../words'

/** Metres before a turn when the voice speaks. A fast car needs to hear it earlier. */
const calls = (way: Way, speed: number) => (way === 'foot' ? [60, 14] : [Math.max(500, speed * 35), Math.max(200, speed * 15), speed > 12 ? speed * 6 : 45, 45])

/**
 * Leads along a route: which turn is next, how far it is, what to say. It works
 * with the satellites, with counted steps, and with nothing at all: then a car
 * goes on by its speed, but never farther than the next turn.
 */
export class Guide {
  along = 0
  /** Without the satellites we have come to a turn and wait for the person to say that it is done. */
  waiting = false
  /** The place is only counted from the speed: a guess must not say that we have come. */
  private guessed = false
  /** First of all one has to turn round. */
  private round: boolean
  private index = 1
  private best = 0
  private backwards = 0
  private said = new Set<string>()
  private lost = 0
  private speed: number
  constructor(readonly route: Route, readonly way: Way) {
    this.round = route.steps[0]!.turn === 'back'
    this.speed = Math.min(way === 'car' ? 14 : 1.4, route.length / Math.max(1, route.seconds))
  }

  get next(): Step { return this.route.steps[this.round ? 0 : this.index]! }
  get after(): Step | undefined { return this.route.steps[this.round ? 1 : this.index + 1] }
  get ahead() { return this.round ? 0 : Math.max(0, this.next.at - this.along) }
  get left() { return Math.max(0, this.route.length - this.along) }
  get seconds() { return this.route.seconds * (this.left / Math.max(1, this.route.length)) }
  get place(): Point { return pointAt(this.route, this.along) }
  get finished() { return !this.guessed && this.next.turn === 'finish' && this.ahead < (this.way === 'car' ? 25 : 12) }
  /** Which way the route goes here, in degrees from the north. */
  get heading() {
    const [p, q] = [this.place, pointAt(this.route, Math.min(this.route.length, this.along + 12))]
    return (Math.atan2(q.x - p.x, q.y - p.y) * 180) / Math.PI
  }

  /** A new place. Returns false when the person has left the route: time to look for another one. */
  here(p: Point, accuracy: number, seconds = 0): boolean {
    const { along, far } = progress(this.route, p, this.along)
    const car = this.way === 'car'
    if (far > Math.max(car ? 45 : 35, accuracy * 2.2)) return ++this.lost < (car ? 3 : 4)
    this.lost = 0
    // On the route, but the wrong way: from here it gets only longer.
    this.best = Math.max(this.best, along)
    if (along > this.best - Math.max(car ? 50 : 35, accuracy * 2.5)) this.backwards = 0
    else if (++this.backwards >= 3) return false
    this.guessed = false
    this.waiting = false
    if (seconds > 0 && along > this.along) this.speed += (Math.min(40, (along - this.along) / seconds) - this.speed) * 0.3
    this.go(along)
    return true
  }

  /** Is this place somewhere beside the route? */
  off(p: Point) { return progress(this.route, p, this.along).far > 45 }

  /** No news for so many seconds: go on as before, up to the turn. */
  coast(seconds: number) {
    if (this.waiting) return
    this.guessed = true
    if (this.round) return void (this.waiting = true)
    const stop = Math.max(this.along, this.next.at - 6)
    const along = this.along + Math.max(this.way === 'car' ? 4 : 0.9, this.speed) * seconds
    this.waiting = along >= stop
    this.go(Math.min(along, stop))
  }

  /** The person says that the turn is behind. */
  passed() {
    this.waiting = this.guessed = false
    const at = this.round ? 0 : this.next.at + 1
    this.round = false
    this.go(this.best = Math.min(this.route.length, at))
  }

  private go(along: number) {
    this.along = along
    if (along > 15) this.round = false
    while (this.index < this.route.steps.length - 1 && this.next.at <= along) this.index++
    // A mistake of the satellites may have carried us over a turn: go back.
    while (this.index > 1 && this.route.steps[this.index - 1]!.at > along + 25) this.index--
  }

  /** What to say now. Every phrase is said once. */
  say(): string | null {
    const { ahead } = this
    const index = this.round ? 0 : this.index
    const when = calls(this.way, this.speed)
    const i = when.findLastIndex((c) => ahead <= c)
    if (i < 0) return null
    const key = `${index}:${i}`
    if (this.said.has(key)) return null
    for (let k = 0; k <= i; k++) this.said.add(`${index}:${k}`)
    // Far away we warn, near the turn we command.
    const last = i === when.length - 1
    const then = i >= when.length - 2 && this.after && this.after.turn !== 'finish' && this.next.length < 60 ? `. Потім ${low(speech(this.after, 0))}` : ''
    // That we have come is said when we really have.
    if (this.next.turn === 'finish' && last && !this.finished) return 'Місце вже поруч'
    return speech(this.next, last ? 0 : ahead) + then
  }
}
const low = (s: string) => s[0]!.toLowerCase() + s.slice(1)
