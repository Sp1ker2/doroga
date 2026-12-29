import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { ask } from './brain'
import { cancelled, loadCity, openCity, Told, type CityCard } from './cities'
import { name, readKept, visit, type Kept, type Own } from './kept'
import { linkTo, readLink, type Spot } from './link'
import { Kind, place, type Head, type Place } from './map/city'
import type { Point, Route, Way } from './map/roads'
import type { Found } from './map/search'
import { Guide } from './where/guide'
import { desk, Locator, type Here, type Signal } from './where/locator'

const read = (key: string) => { try { return localStorage.getItem(key) ?? '' } catch { return '' } }
const write = (key: string, value: string) => { try { localStorage.setItem(key, value) } catch { /* not remembered, nothing else breaks */ } }

export interface OpenCity { head: Head; width: number; height: number; places: Place[]; geo: ReturnType<typeof place> }
export type Sheet = 'none' | 'search' | 'where' | 'pick' | 'route' | 'pickup' | 'board'

export const city = shallowRef<OpenCity | null>(null)
export const opening = reactive({ id: '', part: 0, problem: '' })
export const sheet = ref<Sheet>('none')
export const here = shallowRef<Here | null>(null)
export const signal = ref<Signal>('off')
export const away = ref(0) // how far from the city the satellites put us, km
export const facing = ref<number | null>(null)
export const target = shallowRef<Found | null>(null)
/** Whom we take on the way: first there, and only then to the target. */
export const pickup = shallowRef<Found | null>(null)
export const kept = shallowRef<Kept>(readKept(''))
export const way = ref<Way>(read('doroga-way') === 'foot' ? 'foot' : 'car')
export const route = shallowRef<Route | null>(null)
/** All the routes to choose from; `route` is one of them. */
export const routes = shallowRef<Route[]>([])
/** From the passenger to the target, while we are still going to the passenger. */
export const later = shallowRef<Route | null>(null)
/** Where the driver has touched the map on the way: perhaps that is where the car is. */
export const mark = shallowRef<Point | null>(null)
export const chosen = ref<number | null>(null)
export const problem = ref('')
export const busy = ref(false)
export const voice = ref(read('doroga-voice') !== 'off')
export const kinds = reactive(new Set<number>([Kind.metro, Kind.fuel]))
/** What the guide shows now; it is not reactive itself. */
export const going = shallowRef<{ guide: Guide; turn: number } | null>(null)
export const arrived = ref(false)
export const stepping = ref(false) // we count steps
let locator: Locator | null = null
let trail: Here | null = null // where we were some metres ago
let course: { angle: number; time: number } | null = null // where we are going, from the north
/** The direction in which the person has just moved. */
const heading_ = () => (course && Date.now() - course.time < 60_000 ? course.angle : null)
let after: (() => void) | null = null // what the person wanted before we asked where they are
let look = 0
let screenLock: WakeLockSentinel | null = null

/** Somebody has sent us a place; it waits here until its city is opened. */
export const asked = shallowRef<Spot | null>(readLink(location.hash))
export const sent = ref('') // what the button of sending says

export const lastCity = () => read('doroga-city')
export const sure = computed(() => here.value?.by === 'gps' && signal.value === 'good')

let stopLoading: AbortController | null = null
export const cancel = () => stopLoading?.abort(cancelled)

export async function enter(card: Pick<CityCard, 'id'> & Partial<CityCard>, again = false): Promise<boolean> {
  Object.assign(opening, { id: card.id, part: 0, problem: '' })
  try {
    let file = again ? null : await openCity(card.id)
    if (!file) {
      if (!card.bytes) return false
      file = await loadCity(card as CityCard, (p) => (opening.part = p), (stopLoading = new AbortController()).signal)
    }
    const opened = await ask('open', file)
    leave()
    city.value = { ...opened, geo: place(opened.head) }
    write('doroga-city', card.id)
    kept.value = readKept(read(`doroga-places-${card.id}`))
    locator = new Locator(city.value, {
      here: (h) => moved(h),
      signal: (s, km) => ([signal.value, away.value] = [s, km]),
      facing: (d) => (facing.value = d),
    })
    // Asked at once only if it was allowed before: a question out of nowhere is refused.
    const right = await navigator.permissions?.query({ name: 'geolocation' }).catch(() => null)
    if (right?.state === 'granted') locator.listen()
    void meet()
    return true
  } catch (e) {
    if (e !== cancelled) opening.problem = e instanceof Told ? e.message : 'Не вдалося відкрити місто. Спробуйте ще раз.'
    return false
  } finally {
    opening.id = ''
  }
}

/** Shows the place from the link, if it is in this city. */
export async function meet() {
  const [spot, c] = [asked.value, city.value]
  if (!spot || c?.head.id !== spot.city) return
  asked.value = null
  history.replaceState(null, '', location.pathname + location.search)
  const [x, y] = c.geo.metres(spot.lon, spot.lat)
  if (x < 0 || y < 0 || x > c.width || y > c.height) return
  const title = await ask('name', { x, y }).catch(() => '')
  if (city.value === c) choose({ title: title || 'Точка на карті', note: '', x, y })
}

/** Only by the button: gives a place to the messenger that the person chooses. */
async function send(p: Point, words: string) {
  const c = city.value!
  const text = `${words}, ${c.head.name}. ${linkTo(location.href, { city: c.head.id, ...c.geo.degrees(p.x, p.y) })}`
  try {
    if (navigator.share) await navigator.share({ text })
    else {
      await navigator.clipboard.writeText(text)
      sent.value = 'Скопійовано'
      setTimeout(() => (sent.value = ''), 3000)
    }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') sent.value = 'Не вийшло надіслати'
  }
}
export async function sendMe() {
  const h = here.value
  if (!h) return
  const time = new Date(h.time).toLocaleTimeString('uk', { hour: '2-digit', minute: '2-digit' })
  const street = await ask('name', spot(h)).catch(() => '')
  await send(h, `${sure.value ? 'Я тут' : `О ${time} я приблизно тут`}: ${street || 'точка на карті'}`)
}
export const sendTarget = () => target.value && send(target.value, target.value.title)

export function leave() {
  stop()
  locator?.close()
  locator = null
  here.value = target.value = pickup.value = route.value = later.value = city.value = null
  trail = course = fixed = null
  routes.value = []
  signal.value = 'off'
  sheet.value = 'none'
}

export const listen = () => locator?.listen()

/** The person says where they are. This is believed more than the satellites. */
export function stand(p: Point) {
  locator?.stand(p)
  sheet.value = 'none'
  const go = after
  after = null
  go?.()
}
export const believe = () => locator?.believe()
export const refuse = () => locator?.refuse()

/** Does something that needs our place, and asks for the place first if it is unknown. */
function placed(action: () => void) {
  if (here.value) return action()
  after = action
  listen()
  sheet.value = 'where'
}
export function forgetWish() { after = null }

function forgetRoutes() {
  look++ // whatever is being looked for is not needed any more
  busy.value = false
  route.value = later.value = null
  routes.value = []
}
export function choose(found: Found | null, id: number | null = null) {
  stop()
  target.value = found
  pickup.value = null
  chosen.value = id
  forgetRoutes()
  problem.value = ''
  if (found) {
    sheet.value = 'route'
    if (here.value) void plan()
  } else sheet.value = 'none'
}

/** Somebody is to be taken on the way, or nobody any more. */
export function collect(found: Found | null) {
  pickup.value = found
  sheet.value = 'route'
  forgetRoutes()
  if (here.value) void plan()
}

function keep(next: Kept) {
  kept.value = next
  write(`doroga-places-${city.value!.head.id}`, JSON.stringify(next))
}
export const call = (own: Own) => target.value && keep(name(kept.value, own, target.value))
export const forgetRecent = () => keep({ ...kept.value, recent: [] })

export const lead = () => placed(() => { sheet.value = 'route'; void plan() })

/** Only what the other thread needs: it cannot take the wrappers of Vue. */
const spot = ({ x, y }: Point): Point => ({ x, y })

const search = (from: Point, to: Point, course: number | null, count: number) => ask('routes', spot(from), spot(to), way.value, way.value === 'car' ? course : null, count).catch(() => [] as Route[])

export async function plan(): Promise<void> {
  const [to, by, from, mine] = [target.value, pickup.value, here.value, ++look]
  if (!to || !from) return
  busy.value = true
  const [found, rest] = by ? await Promise.all([search(from, by, heading_(), 1), search(by, to, null, 1)]) : [await search(from, to, heading_(), 3), null]
  if (mine !== look) return // another one was asked since
  busy.value = false
  const whole = found.length > 0 && (!rest || rest.length > 0)
  routes.value = whole ? found : []
  route.value = routes.value[0] ?? null
  later.value = (whole && rest?.[0]) || null
  problem.value = whole ? '' : way.value === 'car' ? 'Сюди не можна проїхати автомобілем.' : 'Дороги сюди на карті немає.'
}
export function prefer(r: Route) { route.value = r }
watch(way, (w) => {
  write('doroga-way', w)
  if (sheet.value === 'route') void plan()
})
watch(signal, (now) => now === 'asking' && going.value && say('GPS показує інше місце. Погляньте на екран'))
watch(voice, (v) => write('doroga-voice', v ? 'on' : 'off'))

// --- on the way

let tick: ReturnType<typeof setInterval> | undefined
let told = 0 // when the guide got its last real news

export function start(on: Way) {
  if (!route.value || !here.value) return
  if (target.value) keep(visit(kept.value, target.value))
  going.value = { guide: new Guide(route.value, on), turn: 0 }
  arrived.value = false
  mark.value = null
  sheet.value = 'none'
  told = before = Date.now()
  quiet = false
  if (locator) locator.way = on
  listen()
  // The compass and the steps may be asked for only right after a touch.
  void locator?.sense().then((ok) => (stepping.value = ok && on === 'foot'))
  void navigator.wakeLock?.request('screen').then((l) => (screenLock = l)).catch(() => {})
  tick = setInterval(beat, 1000)
  if (on === 'foot' || going.value.guide.next.turn === 'finish') say(going.value.guide.say())
  else say(going.value.guide.say() ?? 'Рушайте за стрілкою')
}

export function stop() {
  clearInterval(tick)
  if (locator) locator.way = 'car' // nobody has told us how they move
  going.value = mark.value = null
  stepping.value = false
  void screenLock?.release().catch(() => {})
  screenLock = null
  if ('speechSynthesis' in window) speechSynthesis.cancel()
}

function beat() {
  const g = going.value
  if (!g) return
  // Whoever stood when the news stopped is perhaps still standing at the lights.
  const silent = Date.now() - told > (g.guide.way === 'car' ? (quiet ? 12_000 : 4500) : 9000)
  // On foot counted steps are better than guessing by the speed.
  if (silent && !(g.guide.way === 'foot' && stepping.value) && !(desk() && signal.value === 'good')) {
    g.guide.coast(1)
    locator?.guess(g.guide.place, 'speed', 40)
  }
  show()
}

function show() {
  const g = going.value
  if (!g) return
  going.value = { ...g, turn: g.turn + 1 }
  if (g.guide.finished) {
    stop()
    say(pickup.value ? 'Ви на місці. Забирайте пасажира' : 'Ви на місці')
    if (pickup.value) sheet.value = 'board'
    else arrived.value = true
    return
  }
  say(g.guide.say())
}

/** The passenger is in the car: on to where they are going. */
export async function board() {
  const on = way.value
  pickup.value = null
  await plan()
  if (!route.value) return void (sheet.value = 'route') // it says there what is wrong
  start(on)
}

/** Without the satellites the driver shows the place on the map: at the wheel nothing else is quick enough. */
export function touch(p: Point) { if (signal.value !== 'good') mark.value = p }
export function confirm(yes: boolean) {
  const p = mark.value
  mark.value = null
  if (yes && p) locator?.stand(p)
}

let before = 0
let quiet = false // the last news said that we stand
let fixed: Here | null = null
function moved(h: Here) {
  if (h.by === 'gps') {
    if (fixed) quiet = Math.hypot(h.x - fixed.x, h.y - fixed.y) < 1.5 * Math.max(1, (h.time - fixed.time) / 1000)
    fixed = h
  }
  here.value = h
  if (h.by === 'hand') trail = course = null
  if (h.by === 'gps' || h.by === 'steps') {
    if (!trail) trail = h
    const [dx, dy] = [h.x - trail.x, h.y - trail.y]
    if (Math.hypot(dx, dy) > Math.max(15, h.accuracy * 1.2)) {
      course = { angle: Math.atan2(dx, dy), time: h.time }
      trail = h
    }
  }
  const g = going.value
  if (!g || h.by === 'speed') return
  const seconds = before ? (h.time - before) / 1000 : 0
  before = h.time
  told = Date.now()
  // What the driver has shown is not a mistake of the satellites: no need to wait for it to repeat.
  if (h.by === 'hand' && g.guide.off(h)) return void again(g.guide.way)
  if (!g.guide.here(h, h.accuracy, h.by === 'gps' && seconds < 8 ? seconds : 0)) return void again(g.guide.way)
  show()
}

/** Off the route: another one from here, without a question. */
async function again(on: Way) {
  const [to, from] = [pickup.value ?? target.value, here.value]
  const g = going.value
  if (!to || !from || busy.value) return
  busy.value = true
  const [found] = await ask('routes', spot(from), spot(to), on, heading_(), 1).catch(() => [])
  busy.value = false
  if (!found || going.value?.guide !== g?.guide) return
  route.value = found
  routes.value = [found]
  going.value = { guide: new Guide(found, on), turn: 0 }
  say(found.steps[0]!.turn === 'back' ? 'Ви рухаєтеся в інший бік' : 'Маршрут змінено')
  show()
}

export function passed() {
  const g = going.value
  if (!g) return
  told = Date.now() - 60_000
  g.guide.passed()
  locator?.guess(g.guide.place, 'hand', 60)
  show()
}

let speaker: SpeechSynthesisVoice | null | undefined
export function say(text: string | null) {
  if (!text || !voice.value || !('speechSynthesis' in window)) return
  speaker = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith('uk')) ?? null
  const phrase = new SpeechSynthesisUtterance(text)
  phrase.lang = 'uk-UA'
  if (speaker) phrase.voice = speaker
  speechSynthesis.speak(phrase)
}
/** Is there anybody to speak Ukrainian in this phone? */
export const speaks = () => 'speechSynthesis' in window && speechSynthesis.getVoices().some((v) => v.lang.toLowerCase().startsWith('uk'))
