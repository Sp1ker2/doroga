import { ask } from '../brain'
import { Kind, type Place } from './city'
import { colours, TILE, type Label, type Look } from './paint'
import type { Point, Route } from './roads'

export interface Camera extends Point { scale: number; bearing: number }
export interface Scene {
  here: (Point & { accuracy: number; heading: number | null; sure: boolean }) | null
  route: Route | null
  walked: number
  pin: Point | null
  /** The other routes to choose from, and the part of ours that comes after the passenger. */
  others: Route[]
  later: Route | null
  pickup: Point | null
  mark: Point | null
  places: Place[]
  kinds: ReadonlySet<number>
  chosen: number | null
}

const MIN = 0.012
const MAX = 6
const FONT = '"Geologica Variable", system-ui, sans-serif'
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const marks: Record<number, [colour: string, ink: string, text: string]> = {
  [Kind.metro]: ['#0a8f4d', '#fff', 'М'], [Kind.parking]: ['#0057b8', '#fff', 'P'], [Kind.pharmacy]: ['#12805c', '#fff', '+'],
  [Kind.hospital]: ['#c8102e', '#fff', '+'], [Kind.drink]: ['#1683c7', '#fff', 'В'], [Kind.fuel]: ['#4b5563', '#fff', 'АЗС'], [Kind.help]: ['#e4572e', '#fff', 'Н'],
}

/** The map on the screen: ready squares from the worker, and the living things above them. */
export class View {
  camera: Camera = { x: 0, y: 0, scale: 0.2, bearing: 0 }
  look: Look = 'day'
  /** Where on the screen the centre is, in parts: lower when we drive, so that more is seen ahead. */
  focus = 0.5
  scene: Scene = { here: null, route: null, walked: 0, pin: null, others: [], later: null, pickup: null, mark: null, places: [], kinds: new Set(), chosen: null }
  private readonly ctx: CanvasRenderingContext2D
  private tiles = new Map<string, ImageBitmap | null>() // null: being drawn
  private busy = 0
  private labels: Label[] = []
  private labelled = { x: NaN, y: 0, scale: 0 }
  private asking = false
  private size = { w: 0, h: 0, ratio: 1 }
  private flight: { from: Camera; to: Camera; start: number; time: number } | null = null
  private frame = 0
  private throwing: { vx: number; vy: number; at: number } | null = null
  private born = performance.now()
  private readonly watcher: ResizeObserver
  private closed = false

  constructor(private readonly canvas: HTMLCanvasElement, private readonly city: { width: number; height: number }, private readonly on: { moved(): void; tap(p: Point, place: Place | null): void }) {
    this.ctx = canvas.getContext('2d', { alpha: false })!
    this.watcher = new ResizeObserver(() => {
      const ratio = Math.min(devicePixelRatio || 1, 2)
      this.size = { w: canvas.clientWidth, h: canvas.clientHeight, ratio }
      canvas.width = Math.round(this.size.w * ratio)
      canvas.height = Math.round(this.size.h * ratio)
      this.draw()
    })
    this.watcher.observe(canvas)
    this.listen()
  }

  close() {
    this.closed = true
    this.watcher.disconnect()
    cancelAnimationFrame(this.frame)
    for (const t of this.tiles.values()) t?.close()
    this.tiles.clear()
  }

  redraw = () => { if (!this.frame && !this.closed) this.frame = requestAnimationFrame(this.paint) }

  fly(to: Partial<Camera>, time = 650) {
    const target = { ...(this.flight?.to ?? this.camera), ...to }
    target.scale = Math.max(MIN, Math.min(MAX, target.scale))
    this.throwing = null
    if (calm.matches || !time) {
      this.flight = null
      this.camera = target
    } else {
      const from = { ...this.camera }
      // Turns by the short way.
      from.bearing += Math.round((target.bearing - from.bearing) / (2 * Math.PI)) * 2 * Math.PI
      this.flight = { from, to: target, start: performance.now(), time }
    }
    this.redraw()
  }

  /** Shows a box as a whole, above the panel at the bottom. */
  fit(points: ArrayLike<number>, below = 0.4) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
    for (let i = 0; i < points.length; i += 2) {
      x0 = Math.min(x0, points[i]!)
      x1 = Math.max(x1, points[i]!)
      y0 = Math.min(y0, points[i + 1]!)
      y1 = Math.max(y1, points[i + 1]!)
    }
    const { w, h } = this.size
    const free = h * (1 - below) - 130
    const scale = Math.max(MIN, Math.min(1.6, (w - 90) / Math.max(20, x1 - x0), Math.max(120, free) / Math.max(20, y1 - y0)))
    const middle = (110 + free / 2) / h // of the free part
    this.fly({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 - ((this.focus - middle) * h) / scale, scale, bearing: 0 })
  }

  screen(p: Point): [number, number] {
    const { x, y, scale, bearing } = this.camera
    const [dx, dy] = [(p.x - x) * scale, (y - p.y) * scale]
    const [c, s] = [Math.cos(bearing), Math.sin(bearing)]
    return [this.size.w / 2 + dx * c + dy * s, this.size.h * this.focus - dx * s + dy * c]
  }
  map(sx: number, sy: number): Point {
    const { x, y, scale, bearing } = this.camera
    const [dx, dy] = [sx - this.size.w / 2, sy - this.size.h * this.focus]
    const [c, s] = [Math.cos(bearing), Math.sin(bearing)]
    return { x: x + (dx * c - dy * s) / scale, y: y - (dx * s + dy * c) / scale }
  }

  // --- drawing

  private paint = (now: number) => {
    this.frame = 0
    this.move(now)
    this.draw(now)
    if (this.flight || this.throwing || (!calm.matches && (this.scene.here || this.scene.route || now - this.born < 900))) this.redraw()
  }

  private move(now: number) {
    if (this.flight) {
      const { from, to, start, time } = this.flight
      const t = Math.min(1, (now - start) / time)
      const k = 1 - (1 - t) ** 3
      const mix = (a: number, b: number) => a + (b - a) * k
      this.camera = { x: mix(from.x, to.x), y: mix(from.y, to.y), scale: Math.exp(mix(Math.log(from.scale), Math.log(to.scale))), bearing: mix(from.bearing, to.bearing) }
      if (t === 1) this.flight = null
    }
    if (this.throwing) {
      const t = this.throwing
      const dt = Math.min(50, now - t.at)
      t.at = now
      this.camera.x += t.vx * dt
      this.camera.y += t.vy * dt
      const slow = Math.exp(-dt / 220)
      t.vx *= slow
      t.vy *= slow
      if (Math.hypot(t.vx, t.vy) * this.camera.scale < 0.02) this.throwing = null
    }
    this.camera.x = Math.max(0, Math.min(this.city.width, this.camera.x))
    this.camera.y = Math.max(0, Math.min(this.city.height, this.camera.y))
  }

  private draw(now = performance.now()) {
    const { ctx, camera, size } = this
    const { w, h, ratio } = size
    if (!w || !h) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = colours[this.look].land
    ctx.fillRect(0, 0, w * ratio, h * ratio)

    const level = Math.max(-6, Math.min(2, Math.round(Math.log2(camera.scale))))
    const corners = [this.map(0, 0), this.map(w, 0), this.map(0, h), this.map(w, h)]
    const [x0, x1] = [Math.min(...corners.map((c) => c.x)), Math.max(...corners.map((c) => c.x))]
    const [y0, y1] = [Math.min(...corners.map((c) => c.y)), Math.max(...corners.map((c) => c.y))]
    this.ground(level, x0, y0, x1, y1)
    this.names(x0, y0, x1, y1)

    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    this.path(now)
    const taken = this.marks()
    this.words(taken)
    this.person(now)
  }

  private ground(level: number, x0: number, y0: number, x1: number, y1: number) {
    const { ctx, camera, size } = this
    const [c, s] = [Math.cos(camera.bearing) * size.ratio, Math.sin(camera.bearing) * size.ratio]
    ctx.setTransform(c, -s, s, c, (size.w / 2) * size.ratio, size.h * this.focus * size.ratio)
    const place = (l: number, col: number, row: number) => {
      const side = TILE / 2 ** l
      return [(col * side - camera.x) * camera.scale, (camera.y - this.city.height + row * side) * camera.scale, side * camera.scale] as const
    }
    const side = TILE / 2 ** level
    const wanted: { key: string; col: number; row: number; far: number }[] = []
    for (let row = Math.max(0, Math.floor((this.city.height - y1) / side)); row * side < Math.min(this.city.height, this.city.height - y0); row++) {
      for (let col = Math.max(0, Math.floor(x0 / side)); col * side < Math.min(this.city.width, x1); col++) {
        const key = `${this.look}/${level}/${col}/${row}`
        const tile = this.tiles.get(key)
        const [x, y, size] = place(level, col, row)
        if (tile) {
          this.tiles.delete(key) // moves it to the end: the oldest ones go first
          this.tiles.set(key, tile)
          ctx.drawImage(tile, x, y, size + 0.5, size + 0.5)
          continue
        }
        if (tile === undefined) wanted.push({ key, col, row, far: Math.hypot((col + 0.5) * side - camera.x, this.city.height - (row + 0.5) * side - camera.y) })
        // Until it is ready, a piece of a rougher one is shown.
        for (let up = 1; up < 5; up++) {
          const old = this.tiles.get(`${this.look}/${level - up}/${col >> up}/${row >> up}`)
          if (!old) continue
          const part = old.width / 2 ** up
          ctx.drawImage(old, (col % 2 ** up) * part, (row % 2 ** up) * part, part, part, x, y, size + 0.5, size + 0.5)
          break
        }
      }
    }
    wanted.sort((a, b) => a.far - b.far)
    for (const t of wanted) {
      if (this.busy >= 3) break
      this.busy++
      this.tiles.set(t.key, null)
      ask('tile', t.col, t.row, 2 ** level, this.size.ratio, this.look).then((image) => {
        if (this.closed) return image.close()
        this.tiles.set(t.key, image)
        for (const [key, old] of this.tiles) {
          if (this.tiles.size <= 110) break
          if (old) (old.close(), this.tiles.delete(key))
        }
      }).catch(() => this.tiles.delete(t.key)).finally(() => {
        this.busy--
        this.redraw()
      })
    }
  }

  private names(x0: number, y0: number, x1: number, y1: number) {
    const { x, y, scale } = this.camera
    const was = this.labelled
    const near = Math.hypot(x - was.x, y - was.y) * scale < 90 && Math.abs(Math.log2(scale / was.scale)) < 0.3
    if (this.asking || near) return
    this.asking = true
    ask('labels', x0, y0, x1, y1, scale).then((l) => {
      this.labels = l
      this.labelled = { x, y, scale }
    }).catch(() => {}).finally(() => {
      this.asking = false
      this.redraw()
    })
  }

  private path(now: number) {
    const { route, walked, pin, others, later, pickup, mark } = this.scene
    const { ctx } = this
    ctx.lineJoin = ctx.lineCap = 'round'
    ctx.setLineDash([])
    const line = (list: [number, number][], width: number, colour: string) => {
      ctx.beginPath()
      for (const [x, y] of list) ctx.lineTo(x, y)
      ctx.lineWidth = width
      ctx.strokeStyle = colour
      ctx.stroke()
    }
    const day = this.look === 'day'
    const all = (r: Route) => Array.from(r.along, (_, i) => this.screen({ x: r.points[2 * i]!, y: r.points[2 * i + 1]! }))
    for (const r of others) {
      const points = all(r)
      line(points, 12, day ? '#ffffff' : '#0a0e13')
      line(points, 7, day ? '#8a97a8' : '#67748a')
    }
    if (later) {
      const points = all(later)
      line(points, 12, day ? '#ffffff' : '#0a0e13')
      line(points, 7, day ? '#6f9fe8' : '#4d78b8')
    }
    if (route) {
      const points: [number, number][] = []
      const dim: [number, number][] = []
      for (let i = 0; i < route.along.length; i++) (route.along[i]! < walked ? dim : points).push(this.screen({ x: route.points[2 * i]!, y: route.points[2 * i + 1]! }))
      if (dim.length && points.length) {
        const a = dim.at(-1)!
        const i = dim.length - 1
        const t = (walked - route.along[i]!) / Math.max(0.01, route.along[i + 1]! - route.along[i]!)
        const cut: [number, number] = [a[0] + (points[0]![0] - a[0]) * t, a[1] + (points[0]![1] - a[1]) * t]
        dim.push(cut)
        points.unshift(cut)
      }
      line(dim, 6, this.look === 'day' ? '#8d99a8' : '#56616e')
      line(points, 13, this.look === 'day' ? '#ffffff' : '#0a0e13')
      line(points, 8, '#0a6cff')
      if (!calm.matches) {
        // Light runs along the way to where we go.
        ctx.setLineDash([10, 34])
        ctx.lineDashOffset = -(now / 22) % 44
        line(points, 3, '#ffffffd9')
        ctx.setLineDash([])
      }
    }
    for (const [p, colour] of [[pickup, '#12805c'], [pin, '#e4002b'], [mark, '#e07a00']] as const) {
      if (!p) continue
      const [x, y] = this.screen(p)
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.bezierCurveTo(x - 6, y - 12, x - 15, y - 17, x - 15, y - 28)
      ctx.arc(x, y - 28, 15, Math.PI, 0)
      ctx.bezierCurveTo(x + 15, y - 17, x + 6, y - 12, x, y)
      ctx.fillStyle = colour
      ctx.fill()
      ctx.lineWidth = 2.5
      ctx.strokeStyle = '#fff'
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(x, y - 28, 5, 0, 7)
      ctx.fillStyle = '#fff'
      ctx.fill()
    }
  }

  private marks(): [number, number, number, number][] {
    const { ctx, scene } = this
    const taken: [number, number, number, number][] = []
    this.shown = []
    if (this.camera.scale < 0.05 && scene.chosen === null) return taken
    const big = this.camera.scale > 0.25
    const r = big ? 12 : 8
    const drawOne = (p: Place, size: number) => {
      const [x, y] = this.screen(p)
      if (x < -20 || y < -20 || x > this.size.w + 20 || y > this.size.h + 20) return
      if (size < 16 && taken.some((t) => x + r > t[0] && x - r < t[2] && y + r > t[1] && y - r < t[3])) return
      taken.push([x - size, y - size, x + size, y + size])
      this.shown.push({ x, y, place: p })
      const [colour, ink, text] = marks[p.kind]!
      ctx.beginPath()
      ctx.roundRect(x - size, y - size, 2 * size, 2 * size, size * 0.35)
      ctx.fillStyle = colour
      ctx.fill()
      ctx.lineWidth = 1.5
      ctx.strokeStyle = this.look === 'day' ? '#fff' : '#0a0e13'
      ctx.stroke()
      ctx.fillStyle = ink
      ctx.font = `700 ${(text.length > 1 ? 0.75 : 1.4) * size}px ${FONT}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, x, y + size * 0.06)
    }
    const chosen = scene.places.find((p) => p.id === scene.chosen)
    if (chosen) drawOne(chosen, 17)
    if (this.camera.scale >= 0.05) for (const p of scene.places) if (scene.kinds.has(p.kind) && p !== chosen) drawOne(p, r)
    return taken
  }
  private shown: { x: number; y: number; place: Place }[] = []

  private words(taken: [number, number, number, number][]) {
    const { ctx } = this
    const day = this.look === 'day'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    for (const l of this.labels) {
      const [x, y] = this.screen(l)
      if (x < 0 || y < 0 || x > this.size.w || y > this.size.h) continue
      const house = Number.isNaN(l.angle)
      let angle = house ? 0 : -l.angle - this.camera.bearing
      angle = Math.atan(Math.tan(angle)) // never upside down
      const size = house ? 11 : l.weight > 330 ? 14 : 12.5
      ctx.font = `${house ? 500 : 600} ${size}px ${FONT}`
      const half = ctx.measureText(l.text).width / 2 + 3
      const [bw, bh] = [half * Math.abs(Math.cos(angle)) + 8 * Math.abs(Math.sin(angle)), half * Math.abs(Math.sin(angle)) + 8 * Math.abs(Math.cos(angle))]
      if (taken.some((t) => x + bw > t[0] && x - bw < t[2] && y + bh > t[1] && y - bh < t[3])) continue
      taken.push([x - bw, y - bh, x + bw, y + bh])
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(angle)
      ctx.lineWidth = 3.5
      ctx.strokeStyle = day ? '#ffffffe6' : '#0d1218e6'
      ctx.strokeText(l.text, 0, 0)
      ctx.fillStyle = house ? (day ? '#5b6472' : '#93a0b0') : day ? '#1c2430' : '#e6ebf1'
      ctx.fillText(l.text, 0, 0)
      ctx.restore()
    }
  }

  private person(now: number) {
    const { here } = this.scene
    if (!here) return
    const { ctx } = this
    const [x, y] = this.screen(here)
    const colour = here.sure ? '#0a6cff' : '#e07a00'
    ctx.beginPath()
    ctx.arc(x, y, Math.max(16, here.accuracy * this.camera.scale), 0, 7)
    ctx.fillStyle = colour + '26'
    ctx.fill()
    ctx.lineWidth = 1.5
    ctx.strokeStyle = colour + '80'
    ctx.setLineDash(here.sure ? [] : [6, 5])
    ctx.stroke()
    ctx.setLineDash([])
    if (!calm.matches) {
      const t = (now / 1800) % 1
      ctx.beginPath()
      ctx.arc(x, y, 11 + t * 22, 0, 7)
      ctx.strokeStyle = colour + Math.round((1 - t) * 150).toString(16).padStart(2, '0')
      ctx.lineWidth = 2
      ctx.stroke()
    }
    ctx.save()
    ctx.translate(x, y)
    if (here.heading !== null) {
      ctx.rotate((here.heading * Math.PI) / 180 - this.camera.bearing)
      ctx.beginPath()
      for (const [px, py] of [[0, -21], [14, 14], [0, 7], [-14, 14]] as const) ctx.lineTo(px, py)
      ctx.closePath()
    } else {
      ctx.beginPath()
      ctx.arc(0, 0, 10, 0, 7)
    }
    ctx.lineJoin = 'round'
    ctx.lineWidth = 6
    ctx.strokeStyle = '#fff'
    ctx.stroke()
    ctx.fillStyle = colour
    ctx.fill()
    ctx.restore()
  }

  // --- fingers and the mouse

  zoom(times: number, sx = this.size.w / 2, sy = this.size.h * this.focus, smooth = false) {
    const scale = Math.max(MIN, Math.min(MAX, (this.flight?.to.scale ?? this.camera.scale) * times))
    if (smooth) return this.fly({ scale }, 280)
    const before = this.map(sx, sy)
    this.camera.scale = scale
    const after = this.map(sx, sy)
    this.camera.x += before.x - after.x
    this.camera.y += before.y - after.y
    this.redraw()
  }

  private listen() {
    const el = this.canvas
    const fingers = new Map<number, { x: number; y: number }>()
    let [moved, last, vx, vy, lastTap] = [0, 0, 0, 0, 0]
    const at = (e: PointerEvent) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
    el.addEventListener('pointerdown', (e) => {
      try { el.setPointerCapture(e.pointerId) } catch { /* the finger is already gone */ }
      fingers.set(e.pointerId, at(e))
      if (fingers.size === 1) [moved, vx, vy, last] = [0, 0, 0, e.timeStamp]
      this.throwing = this.flight = null
    })
    el.addEventListener('pointermove', (e) => {
      const was = fingers.get(e.pointerId)
      if (!was) return
      const now = at(e)
      const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1]
      moved += Math.hypot(now.x - was.x, now.y - was.y)
      if (moved < 6 && !other) return
      const [p, q] = [this.map(was.x, was.y), this.map(now.x, now.y)]
      this.camera.x += p.x - q.x
      this.camera.y += p.y - q.y
      if (other) {
        const [a, b] = [Math.hypot(was.x - other.x, was.y - other.y), Math.hypot(now.x - other.x, now.y - other.y)]
        // The dragging has moved the still finger too: put the middle back.
        this.camera.x -= (p.x - q.x) / 2
        this.camera.y -= (p.y - q.y) / 2
        if (a > 10 && b > 10) this.zoom(b / a, (now.x + other.x) / 2, (now.y + other.y) / 2)
      } else {
        const dt = Math.max(1, e.timeStamp - last)
        vx = vx * 0.6 + ((p.x - q.x) / dt) * 0.4
        vy = vy * 0.6 + ((p.y - q.y) / dt) * 0.4
        last = e.timeStamp
      }
      fingers.set(e.pointerId, now)
      this.on.moved()
      this.redraw()
    })
    const up = (e: PointerEvent) => {
      if (!fingers.delete(e.pointerId) || fingers.size) return
      const p = at(e)
      if (moved >= 6) {
        if (e.timeStamp - last < 60 && !calm.matches) this.throwing = { vx, vy, at: performance.now() }
        this.redraw()
      } else if (e.type === 'pointerup') {
        if (e.timeStamp - lastTap < 300) {
          this.zoom(2, p.x, p.y)
          this.on.moved()
        } else {
          const place = this.shown.find((m) => Math.hypot(m.x - p.x, m.y - p.y) < 22)?.place ?? null
          this.on.tap(place ?? this.map(p.x, p.y), place)
        }
        lastTap = e.timeStamp
      }
    }
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('wheel', (e) => {
      e.preventDefault()
      this.flight = null
      const r = el.getBoundingClientRect()
      this.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX - r.left, e.clientY - r.top)
      this.on.moved()
    }, { passive: false })
    el.addEventListener('keydown', (e) => {
      const step = 90 / this.camera.scale
      const go: Record<string, () => void> = {
        ArrowUp: () => this.fly({ y: this.camera.y + step }, 200), ArrowDown: () => this.fly({ y: this.camera.y - step }, 200),
        ArrowLeft: () => this.fly({ x: this.camera.x - step }, 200), ArrowRight: () => this.fly({ x: this.camera.x + step }, 200),
        '+': () => this.zoom(1.6, undefined, undefined, true), '=': () => this.zoom(1.6, undefined, undefined, true), '-': () => this.zoom(1 / 1.6, undefined, undefined, true),
      }
      if (!go[e.key]) return
      e.preventDefault()
      this.on.moved()
      go[e.key]!()
    })
  }
}
