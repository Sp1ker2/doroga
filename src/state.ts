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
export type Sheet = 'none' | 'search' | 'where' | 'pick' | 'hide' | 'route'

export const city = shallowRef<OpenCity | null>(null)
export const opening = reactive({ id: '', part: 0, problem: '' })
export const sheet = ref<Sheet>('none')
export const here = shallowRef<Here | null>(null)
export const signal = ref<Signal>('off')
export const away = ref(0) // how far from the city the satellites put us, km
export const facing = ref<number | null>(null)
export const target = shallowRef<Found | null>(null)
export const kept = shallowRef<Kept>(readKept(''))
export const way = ref<Way>(read('doroga-way') === 'car' ? 'car' : 'foot')
export const route = shallowRef<Route | null>(null)
export const shelters = shallowRef<{ place: Place; route: Route }[]>([])
export const chosen = ref<number | null>(null)
export const problem = ref('')
export const busy = ref(false)
export const voice = ref(read('doroga-voice') !== 'off')
export const kinds = reactive(new Set<number>([Kind.shelter, Kind.metro]))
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
  here.value = target.value = route.value = city.value = null
  trail = course = fixed = null
  shelters.value = []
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

export function choose(found: Found | null, id: number | null = null) {
  stop()
  target.value = found
  shelters.value = []
  chosen.value = id
  route.value = null
  problem.value = ''
  if (found) {
    sheet.value = 'route'
    if (here.value) void plan()
  } else sheet.value = 'none'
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

export async function plan(): Promise<void> {
  const [to, from, mine] = [target.value, here.value, ++look]
  if (!to || !from) return
  busy.value = true
  const found = await ask('route', spot(from), spot(to), way.value, way.value === 'car' ? heading_() : null).catch(() => null)
  if (mine !== look) return // another one was asked since
  busy.value = false
  route.value = found
  problem.value = found ? '' : way.value === 'car' ? 'Сюди не можна проїхати автомобілем. Спробуйте пішки.' : 'Дороги сюди на карті немає.'
}
watch(way, (w) => {
  write('doroga-way', w)
  if (sheet.value === 'route') void plan()
})
watch(signal, (now) => now === 'asking' && going.value && say('GPS показує інше місце. Погляньте на екран'))
watch(voice, (v) => write('doroga-voice', v ? 'on' : 'off'))

export const hide = () => placed(async () => {
  stop()
  const mine = ++look
  sheet.value = 'hide'
  busy.value = true
  problem.value = ''
  shelters.value = []
  const list = await ask('hide', spot(here.value!), 6).catch(() => [])
  if (mine !== look) return
  busy.value = false
  shelters.value = list
  if (list[0]) aim(0)
  else problem.value = 'На карті немає укриттів, до яких можна дійти звідси.'
})
export function aim(i: number) {
  const s = shelters.value[i]!
  chosen.value = s.place.id
  route.value = s.route
  target.value = { title: s.place.name || 'Укриття', note: '', x: s.place.x, y: s.place.y }
}

// --- on the way

let tick: ReturnType<typeof setInterval> | undefined
let told = 0 // when the guide got its last real news

export function start(on: Way) {
  if (!route.value || !here.value) return
  if (target.value && !shelters.value.length) keep(visit(kept.value, target.value))
  going.value = { guide: new Guide(route.value, on), turn: 0 }
  arrived.value = false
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
  going.value = null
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
    say('Ви на місці')
    arrived.value = true
    stop()
    return
  }
  say(g.guide.say())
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
  if (!g.guide.here(h, h.accuracy, h.by === 'gps' && seconds < 8 ? seconds : 0)) return void again(g.guide.way)
  show()
}

/** Off the route: another one from here, without a question. */
async function again(on: Way) {
  const [to, from] = [target.value, here.value]
  const g = going.value
  if (!to || !from || busy.value) return
  busy.value = true
  const found = await ask('route', spot(from), spot(to), on, heading_()).catch(() => null)
  busy.value = false
  if (!found || going.value?.guide !== g?.guide) return
  route.value = found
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
