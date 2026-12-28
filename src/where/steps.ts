/** Counts steps by the shaking of the phone. */
export class Pedometer {
  private slow = 9.81 // gravity
  private smooth = 0
  private high = false
  private last = -Infinity
  private before = -Infinity
  /** Returns true when a step was made. `size` is the whole acceleration, with gravity. */
  feel(size: number, time: number): boolean {
    this.slow += (size - this.slow) * 0.02
    this.smooth += (size - this.slow - this.smooth) * 0.35
    if (!this.high && this.smooth > 0.9) {
      this.high = true
      const gap = time - this.last
      if (gap < 280) return false // people do not step so often: it is one step shaking twice
      this.before = this.last
      this.last = time
      // One shake is not walking: two in the rhythm of steps are.
      return time - this.before < 1500
    }
    if (this.smooth < 0.2) this.high = false
    return false
  }
}

const turn = (a: number) => ((a % 360) + 360) % 360

/** Where the top of the phone looks, in degrees from the north. */
export function heading(e: { alpha: number | null; beta: number | null; gamma: number | null; absolute?: boolean; webkitCompassHeading?: number }, screen: number): number | null {
  if (typeof e.webkitCompassHeading === 'number') return turn(e.webkitCompassHeading + screen)
  if (e.alpha === null || !e.absolute) return null
  const [a, b, g] = [e.alpha, e.beta ?? 0, e.gamma ?? 0].map((d) => (d * Math.PI) / 180) as [number, number, number]
  // The phone held upright has no "top" on the map: take where its back looks.
  if (Math.abs(b) > 1.1) {
    const x = -Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g)
    const y = -Math.sin(a) * Math.sin(g) + Math.cos(a) * Math.sin(b) * Math.cos(g)
    return turn((Math.atan2(x, y) * 180) / Math.PI)
  }
  return turn(360 - e.alpha + screen)
}
