/**
 * Decides whether to believe the satellites. During an alert they are often
 * silent, or worse: the phone confidently shows another city. A wrong place is
 * more dangerous than none, so in doubt we keep the last good one and ask.
 */
export interface Fix { x: number; y: number; accuracy: number; time: number }
export type Verdict =
  | 'good' // take it
  | 'rough' // true, but only about where
  | 'far' // it is not in this city at all
  | 'jump' // nobody moves so fast
  | 'waiting' // a jump, but it may be true: ask the person

export interface Area { width: number; height: number }

const FAST = { car: 45, foot: 6 } // metres a second: 160 km/h, or running
const ASK_AFTER = 15_000 // a steady place for so long may be true

export class Trust {
  private good: Fix | null = null
  private other: Fix[] = [] // places that we did not believe, one after another
  private began = 0 // when the first of them came
  /** On foot nobody moves like a car. Until we know, it may be a car. */
  way: keyof typeof FAST = 'car'
  constructor(private readonly city: Area) {}

  get last() { return this.good }

  /** The person has shown where they are: from now on this is the truth. */
  set(fix: Fix) {
    this.good = fix
    this.other = []
  }

  /** Counted by steps: better than nothing, but it does not make the satellites wrong. */
  count(fix: Fix) { this.good = fix }

  /** The person agrees that the satellites are right after all. */
  believe() {
    const last = this.other.at(-1)
    if (last) this.set(last)
    return last ?? null
  }

  judge(fix: Fix): Verdict {
    const edge = 3000
    if (![fix.x, fix.y, fix.accuracy].every(Number.isFinite) || fix.x < -edge || fix.y < -edge || fix.x > this.city.width + edge || fix.y > this.city.height + edge) return 'far'
    const rough = fix.accuracy > 120
    const was = this.good
    if (was) {
      // A lie does not become true because it is repeated: what counts is when the other place appeared.
      const since = this.together(fix) ? this.began : fix.time
      const seconds = Math.max(1, (since - was.time) / 1000)
      // Both places have their own mistake; it is not a movement.
      const moved = Math.max(0, Math.hypot(fix.x - was.x, fix.y - was.y) - was.accuracy - fix.accuracy)
      if (moved > FAST[this.way] * seconds || moved > 1500 + this.far(seconds)) return this.doubt(fix)
    }
    if (rough) return 'rough'
    this.set(fix)
    return 'good'
  }

  /** After a long silence a person may be anywhere they could have walked or driven slowly. */
  private far(seconds: number) { return seconds * 12 }

  /** Does it go on from the last place that we did not believe? */
  private together(fix: Fix): boolean {
    const before = this.other.at(-1)
    return !!before && Math.hypot(fix.x - before.x, fix.y - before.y) <= FAST[this.way] * Math.max(1, (fix.time - before.time) / 1000) + fix.accuracy
  }

  private doubt(fix: Fix): Verdict {
    if (!this.together(fix)) this.began = fix.time
    this.other = this.together(fix) ? [...this.other, fix].slice(-60) : [fix]
    return fix.time - this.began >= ASK_AFTER && this.other.length >= 4 ? 'waiting' : 'jump'
  }
}
