import { ask } from '../brain'
import type { Point } from '../map/roads'
import type { place } from '../map/city'
import { heading, Pedometer } from './steps'
import { Trust, type Fix } from './trust'

export type Signal =
  | 'off' // not asked for yet
  | 'seeking'
  | 'good'
  | 'rough' // by the network: about here
  | 'silent' // was, and is not any more
  | 'far' // shows a place outside the city
  | 'lying' // jumps
  | 'asking' // steadily shows another place: perhaps it is true
  | 'denied'
export interface Here extends Point { accuracy: number; by: 'gps' | 'net' | 'steps' | 'speed' | 'hand'; time: number }

const SILENCE = 12_000
const ASK_AGAIN = 2500
/** A phone hears the satellites every second. A computer has none: while it stands still, no news is good news. */
export const desk = () => !matchMedia('(any-pointer: coarse)').matches

/** Puts together everything that can tell where we are. Nothing of it leaves the phone. */
export class Locator {
  private readonly trust: Trust
  private readonly feet = new Pedometer()
  private watching: number | null = null
  private timer: ReturnType<typeof setInterval>
  private last = 0 // when the satellites gave something good
  private heard = Date.now() // when they said anything at all
  private now: Here | null = null
  private walking = false // the worker has a place to count from
  private compass: number | null = null
  private sensing: Promise<boolean> | null = null
  private signal: Signal = 'off'
  private listeners = new AbortController()

  constructor(private readonly city: { width: number; height: number; geo: ReturnType<typeof place> }, private readonly on: { here(h: Here): void; signal(s: Signal, km: number): void; facing(d: number | null): void }) {
    this.trust = new Trust(city)
    this.timer = setInterval(() => {
      if (this.watching === null) return
      // A phone that lies still may say nothing for long, though all is well: ask again.
      if (Date.now() - this.heard > ASK_AGAIN) {
        this.heard = Date.now()
        navigator.geolocation.getCurrentPosition((p) => this.fix(p), () => {}, { enableHighAccuracy: true, maximumAge: 0, timeout: 5000 })
      }
      if (this.signal === 'good' && !desk() && Date.now() - this.last > SILENCE) this.tell('silent')
    }, 1000)
  }

  /** How the person moves: it says what is possible. */
  set way(way: 'car' | 'foot') { this.trust.way = way }

  close() {
    clearInterval(this.timer)
    this.listeners.abort()
    if (this.watching !== null) navigator.geolocation.clearWatch(this.watching)
  }

  private tell(s: Signal, km = 0) {
    this.signal = s
    this.on.signal(s, km)
  }

  listen() {
    if (this.watching !== null || !('geolocation' in navigator)) return
    if (this.signal === 'off' || this.signal === 'denied') this.tell('seeking')
    this.watching = navigator.geolocation.watchPosition((p) => this.fix(p), (e) => {
      if (e.code === e.PERMISSION_DENIED) {
        navigator.geolocation.clearWatch(this.watching!)
        this.watching = null
        this.tell('denied')
      } else if (this.signal === 'seeking' || (this.signal === 'good' && !desk())) this.tell('silent')
    }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20_000 })
  }

  private fix({ coords, timestamp }: GeolocationPosition) {
    this.heard = Date.now()
    const [x, y] = this.city.geo.metres(coords.longitude, coords.latitude)
    // The clock of the phone and not of the satellites: a false signal brings a false time.
    const fix: Fix = { x, y, accuracy: coords.accuracy, time: Math.abs(timestamp - Date.now()) < 60_000 ? timestamp : Date.now() }
    const verdict = this.trust.judge(fix)
    if (verdict === 'far') return this.tell('far', Math.round(Math.hypot(x - this.city.width / 2, y - this.city.height / 2) / 1000))
    if (verdict === 'jump') return this.signal !== 'asking' && this.tell('lying')
    if (verdict === 'waiting') return this.tell('asking')
    if (verdict === 'rough') {
      if (this.signal !== 'good') this.tell('rough')
      // A rough place is better than nothing, but worse than what we have counted.
      if (!this.now || this.now.by === 'net') this.put({ ...fix, by: 'net' })
      return
    }
    this.last = Date.now()
    this.tell('good')
    this.put({ ...fix, by: 'gps' })
  }

  private put(h: Here) {
    this.now = h
    if (h.by !== 'steps') this.walking = false
    this.on.here(h)
  }

  /** The person knows better. */
  stand(p: Point) {
    const fix = { ...p, accuracy: 15, time: Date.now() }
    this.trust.set(fix)
    if (this.signal === 'asking') this.tell('lying')
    this.put({ ...fix, by: 'hand' })
  }
  guess(p: Point, by: 'speed' | 'hand', accuracy: number) {
    const fix = { ...p, accuracy, time: Date.now() }
    // What the person has confirmed is a fact. What we count by the speed is not:
    // the true signal must be able to return and correct it.
    if (by === 'hand') this.trust.set(fix)
    this.put({ ...fix, by })
  }
  believe() {
    const fix = this.trust.believe()
    if (!fix) return
    this.last = Date.now()
    this.tell('good')
    this.put({ ...fix, by: 'gps' })
  }
  refuse() {
    if (this.now) this.trust.set({ ...this.now, time: Date.now() })
    this.tell('lying')
  }

  /** Turns on the compass and the counting of steps. An iPhone asks the person for it. */
  sense(): Promise<boolean> {
    return (this.sensing ??= this.feel().then((ok) => {
      if (!ok) this.sensing = null
      return ok
    }))
  }
  private async feel(): Promise<boolean> {
    type Asks = { requestPermission?: () => Promise<string> }
    if (typeof DeviceMotionEvent === 'undefined' || typeof DeviceOrientationEvent === 'undefined') return false
    try {
      const rights = await Promise.all([(DeviceMotionEvent as unknown as Asks).requestPermission?.() ?? 'granted', (DeviceOrientationEvent as unknown as Asks).requestPermission?.() ?? 'granted'])
      if (rights.some((r) => r !== 'granted')) return false
    } catch {
      return false
    }
    const { signal } = this.listeners
    const turned = (e: DeviceOrientationEvent) => {
      const d = heading(e as never, screen.orientation?.angle ?? 0)
      if (d === null) return
      this.compass = d
      this.on.facing(d)
    }
    // Android gives the true north only in a separate event.
    addEventListener('ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation', turned as EventListener, { signal })
    let shaken = false
    addEventListener('devicemotion', (e) => {
      const a = e.accelerationIncludingGravity
      if (!a || a.x === null || a.y === null || a.z === null) return
      shaken = true
      if (this.feet.feel(Math.hypot(a.x, a.y, a.z), performance.now())) void this.step()
    }, { signal })
    // A computer has the events but nothing to feel with.
    await new Promise((ok) => setTimeout(ok, 700))
    return shaken && this.compass !== null
  }

  private async step() {
    // While the satellites tell the truth, steps are not needed.
    if (!this.now || this.compass === null || this.signal === 'good') return
    if (!this.walking) {
      this.walking = true
      await ask('walk', { x: this.now.x, y: this.now.y }, this.now.accuracy)
    }
    const g = await ask('step', this.compass)
    if (!this.walking) return // a better place has come meanwhile
    const h: Here = { x: g.x, y: g.y, accuracy: g.spread, by: 'steps', time: Date.now() }
    this.trust.count(h)
    this.put(h)
  }
}
