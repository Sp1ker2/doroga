<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, useTemplateRef, watch } from 'vue'
import { ask } from './brain'
import { Kind } from './map/city'
import { progress } from './map/roads'
import { placeName, type Found } from './map/search'
import { View } from './map/view'
import CityPicker from './parts/CityPicker.vue'
import GuideSign from './parts/GuideSign.vue'
import PlaceSearch from './parts/PlaceSearch.vue'
import * as s from './state'
import { dark, toggleTheme } from './theme'
import { same } from './kept'
import { googleLink, readLink } from './link'
import { ago, arrival, distance, minutes, wayName } from './words'

const { city, sheet, here, signal, away, target, way, route, routes, later, pickup, mark, chosen, problem, busy, kinds, going, arrived, facing, opening, kept, sent } = s
const picking = ref(false)
const ready = ref(false)
const canvas = useTemplateRef('canvas')
const view = reactive({ follow: true, turned: false, now: Date.now() })
let map: View | null = null
const clock = setInterval(() => (view.now = Date.now()), 10_000)

onMounted(async () => {
  addEventListener('hashchange', linked)
  const id = s.asked.value?.city ?? s.lastCity()
  if (!id || !(await s.enter({ id }))) picking.value = true
  ready.value = true
})
onBeforeUnmount(() => (clearInterval(clock), removeEventListener('hashchange', linked), map?.close()))
/** A link was opened while the map is already here. */
async function linked() {
  s.asked.value = readLink(location.hash)
  const spot = s.asked.value
  if (!spot) return
  if (city.value?.head.id === spot.city) await s.meet()
  else picking.value = !(await s.enter({ id: spot.city }))
}

watch([city, canvas], ([c, el]) => {
  map?.close()
  map = null
  if (!c || !el) return
  map = new View(el, c, {
    moved: () => ((view.follow = false), (view.turned = Math.abs(map!.camera.bearing) > 0.01)),
    tap: async (p, place) => {
      if (going.value) return s.touch(p)
      if (sheet.value === 'pick' || sheet.value === 'board') return
      // A finger on a grey line chooses that route.
      const line = sheet.value === 'route' && routes.value.map((r) => ({ r, far: progress(r, p).far })).sort((a, b) => a.far - b.far)[0]
      if (line && line.far * map!.camera.scale < 16) return s.prefer(line.r)
      const title = place ? place.name || placeName[place.kind]![0]!.toUpperCase() + placeName[place.kind]!.slice(1) : await ask('name', p)
      const found = { title: title || 'Точка на карті', note: place ? placeName[place.kind]! : '', x: p.x, y: p.y }
      if (sheet.value === 'pickup') s.collect(found)
      else s.choose(found, place?.id ?? null)
    },
  })
  const { lon, lat } = { lon: c.head.west + c.head.w / c.head.scale / 2, lat: c.head.south + c.head.h / c.head.scale / 2 }
  const [x, y] = c.geo.metres(lon, lat)
  Object.assign(map.camera, { x, y, scale: 0.12 })
  map.fly({ scale: 0.3 }, 1100)
  paint()
}, { flush: 'post' })

/** Where on the screen there is room for the arrow, between the sign and the panel. */
function free(): number {
  const [top, bottom] = ['.sign', '.foot'].map((s) => document.querySelector(s)?.getBoundingClientRect())
  if (!top || !bottom || bottom.top <= top.bottom) return 0.66
  return (top.bottom * 0.3 + bottom.top * 0.7) / innerHeight
}
function paint() {
  if (!map) return
  const [h, g] = [here.value, going.value?.guide]
  map.look = dark.value ? 'night' : 'day'
  // On the way the arrow stands on the road and not beside it.
  const on = g && h ? g.place : h
  Object.assign(map.scene, {
    here: h && on ? { x: on.x, y: on.y, accuracy: h.accuracy, sure: s.sure.value, heading: g ? g.heading : facing.value } : null,
    route: route.value, walked: g?.along ?? 0, pin: chosen.value === null ? target.value : null, places: city.value?.places ?? [], kinds, chosen: chosen.value,
    others: g ? [] : routes.value.filter((r) => r !== route.value), later: later.value, pickup: pickup.value, mark: mark.value,
  })
  map.focus = g ? free() : 0.5
  if (view.follow && on) {
    if (g) map.fly({ x: on.x, y: on.y, scale: g.way === 'car' ? (g.ahead < 250 ? 1.1 : 0.6) : 1.8, bearing: (g.heading * Math.PI) / 180 }, 950)
    else if (sheet.value === 'none') map.fly({ x: on.x, y: on.y, scale: Math.max(map.camera.scale, 0.8) })
  }
  map.redraw()
}
watch([here, facing, route, routes, later, target, pickup, mark, chosen, going, dark, () => kinds.size], paint)
watch(routes, async (list) => {
  await new Promise((ok) => setTimeout(ok, 420)) // the panel is still coming, and nobody knows yet how high it is
  if (!list.length || going.value || sheet.value !== 'route' || list !== routes.value) return
  // All of them must be seen above the panel, to choose with the eyes.
  const panel = document.querySelector('.panel')?.getBoundingClientRect()
  map?.fit([...list, ...(later.value ? [later.value] : [])].flatMap((r) => Array.from(r.points)), panel && panel.width > innerWidth * 0.6 ? panel.height / innerHeight : 0.1)
}, { flush: 'post' })
watch(target, (t) => t && !route.value && !going.value && map?.fly({ x: t.x, y: t.y, scale: Math.max(0.8, map.camera.scale) }))
watch(() => !!going.value, (on) => {
  view.follow = true
  if (!on) map?.fly({ bearing: 0 })
})

function mine() {
  s.listen()
  view.follow = true
  view.turned = false
  if (!here.value) sheet.value = 'where'
  else map?.fly({ bearing: 0 })
  paint()
}
function pickHere() {
  sheet.value = 'pick'
  view.follow = false
}
const standHere = () => map && (s.stand({ x: map.camera.x, y: map.camera.y }), (view.follow = true), paint())
function standAt(f: Found) {
  view.follow = true
  s.stand(f)
}
function close() {
  s.forgetWish()
  if (sheet.value === 'pickup') return void (sheet.value = 'route')
  if (sheet.value === 'route' || sheet.value === 'board') s.choose(null)
  sheet.value = 'none'
}
async function another() {
  picking.value = !picking.value
}

const state = computed(() => {
  const was = here.value ? `Показуємо місце, де ви були ${ago(view.now - here.value.time)}.` : 'Покажіть на карті, де ви.'
  switch (signal.value) {
    case 'good': return null
    case 'off': case 'seeking': return here.value ? null : { bad: false, text: 'Шукаємо, де ви…' }
    case 'rough': return { bad: false, text: "Місце приблизне, за мережею. Уточніть його, якщо треба." }
    case 'silent': return { bad: true, text: `GPS мовчить. ${was}` }
    case 'far': return { bad: true, text: `GPS показує, що ви за ${away.value} км звідси. Схоже на глушіння, не віримо. ${was}` }
    case 'lying': return { bad: true, text: `GPS стрибає, йому не можна вірити. ${was}` }
    case 'asking': return { bad: true, text: 'GPS упевнено показує інше місце. Ви справді там?', ask: true }
    case 'denied': return { bad: false, text: `Геопозицію вимкнено. ${here.value ? '' : was}` }
  }
})
const extra = [Kind.fuel, Kind.pharmacy, Kind.hospital, Kind.parking]
const time = computed(() => (route.value?.seconds ?? 0) + (later.value?.seconds ?? 0))
const length = computed(() => (route.value?.length ?? 0) + (later.value?.length ?? 0))
const google = computed(() => {
  const [c, to, by] = [city.value, target.value, pickup.value]
  return c && to ? googleLink(c.geo.degrees(to.x, to.y), by && c.geo.degrees(by.x, by.y), way.value) : ''
})
</script>

<template>
  <CityPicker v-if="picking" @close="picking = false" />
  <p v-if="!ready && !city" class="opening">{{ opening.id ? 'Відкриваємо карту…' : '' }}</p>
  <div v-if="city" v-show="!picking" class="map">
    <canvas ref="canvas" tabindex="0" role="application" :aria-label="`Карта: ${city.head.name}. Стрілки рухають, плюс і мінус змінюють масштаб.`"></canvas>

    <Transition name="sign">
      <GuideSign v-if="going" :key="0" />
    </Transition>

    <template v-if="!going">
      <header v-if="sheet !== 'pick'">
        <button type="button" class="ask card" @click="sheet = 'search'"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5L21 21" /></svg>Куди їдемо?</button>
        <button type="button" class="town card" @click="another">{{ city.head.name }}</button>
      </header>
      <div v-if="state && sheet !== 'where'" class="state card" :class="{ bad: state.bad }" role="status">
        <p>{{ state.text }}</p>
        <template v-if="state.ask"><button type="button" class="quiet" @click="s.believe()">Так, я там</button><button type="button" class="quiet" @click="s.refuse()">Ні</button></template>
        <button v-else-if="sheet !== 'pick' && signal !== 'seeking'" type="button" class="quiet" @click="pickHere">Показати, де я</button>
      </div>
    </template>

    <div class="tools" :class="{ driving: going }">
      <button v-if="!going" type="button" class="card" :aria-label="dark ? 'Світла тема' : 'Темна тема'" @click="toggleTheme"><svg viewBox="0 0 24 24" :class="{ dark }"><circle class="sun" cx="12" cy="12" r="5.5" /><circle class="moon" cx="16.5" cy="8.5" r="5.5" /><path class="rays" d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3M4.6 4.6l2.1 2.1M17.3 17.3l2.1 2.1M4.6 19.4l2.1-2.1M17.3 6.7l2.1-2.1" /></svg></button>
      <button v-if="!going" type="button" class="card" aria-label="Наблизити" @click="map?.zoom(1.8, undefined, undefined, true)"><svg viewBox="0 0 24 24"><path class="thin" d="M12 5v14M5 12h14" /></svg></button>
      <button v-if="!going" type="button" class="card" aria-label="Віддалити" @click="map?.zoom(1 / 1.8, undefined, undefined, true)"><svg viewBox="0 0 24 24"><path class="thin" d="M5 12h14" /></svg></button>
      <button type="button" class="card" :class="{ on: view.follow && here }" aria-label="Де я" @click="mine"><svg viewBox="0 0 24 24"><path d="M12 2l8 19-8-4.5L4 21z" /></svg></button>
    </div>

    <template v-if="sheet === 'pick'">
      <svg class="cross" viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="20" /><path d="M30 2v18M30 40v18M2 30h18M40 30h18" /></svg>
      <div class="panel card slim"><p>Посуньте карту так, щоб хрестик став на ваше місце.</p><button type="button" class="main" @click="standHere">Я тут</button><button type="button" class="quiet" @click="close">Скасувати</button></div>
    </template>

    <Transition name="sheet" mode="out-in">
      <section v-if="sheet === 'search'" class="panel card" aria-label="Пошук">
        <PlaceSearch label="Куди їдемо?" hint="Вулиця, будинок або заклад" @pick="s.choose($event)" />
        <div class="kinds" role="group" aria-label="Показати на карті">
          <button v-for="k in extra" :key="k" type="button" class="quiet" :aria-pressed="kinds.has(k)" @click="kinds.has(k) ? kinds.delete(k) : kinds.add(k)">{{ ['', '', 'Паркінги', 'Аптеки', 'Лікарні', '', 'Заправки'][k] }}</button>
        </div>
        <button v-if="here" type="button" class="quiet" @click="s.sendMe">{{ sent || 'Надіслати, де я' }}</button>
        <button type="button" class="quiet" @click="close">Закрити</button>
      </section>

      <section v-else-if="sheet === 'where'" class="panel card" aria-label="Де ви?">
        <h2>Де ви зараз?</h2>
        <p class="soft">{{ signal === 'seeking' ? 'Чекаємо на GPS. Можна не чекати:' : state?.text ?? 'Подивіться на табличку найближчого будинку.' }}</p>
        <button type="button" class="main" @click="pickHere">Показати на карті</button>
        <PlaceSearch label="Адреса поруч із вами" hint="Адреса поруч або дві вулиці" @pick="standAt" />
        <button type="button" class="quiet" @click="close">Скасувати</button>
      </section>

      <section v-else-if="sheet === 'pickup'" class="panel card" aria-label="Звідки забрати">
        <h2>Звідки забрати?</h2>
        <PlaceSearch label="Адреса пасажира" hint="Адреса, або торкніться карти" @pick="s.collect($event)" />
        <button type="button" class="quiet" @click="close">Скасувати</button>
      </section>

      <section v-else-if="sheet === 'board'" class="panel card" aria-label="Пасажир">
        <p class="soft">Ви на місці. Забираємо пасажира:</p>
        <h2>{{ pickup?.title }}</h2>
        <p v-if="later && target" class="soft">Далі: {{ target.title }}, {{ minutes(later.seconds) }}, {{ distance(later.length) }}</p>
        <button type="button" class="main go" :disabled="busy" @click="s.board">Пасажир сів, поїхали</button>
        <button type="button" class="quiet" @click="close">Скасувати поїздку</button>
      </section>

      <section v-else-if="sheet === 'route' && target" class="panel card" aria-label="Маршрут">
        <button type="button" class="shut" aria-label="Закрити" @click="close"><svg viewBox="0 0 24 24"><path class="thin" d="M6 6l12 12M18 6L6 18" /></svg></button>
        <div class="stops">
          <button v-if="!pickup" type="button" class="from" @click="sheet = 'pickup'">Забрати пасажира дорогою</button>
          <p v-else class="from"><span>{{ pickup.title }}</span><button type="button" aria-label="Не забирати пасажира" @click="s.collect(null)">Прибрати</button></p>
          <h2>{{ target.title }}</h2>
        </div>
        <p v-if="busy" class="soft">Прокладаємо…</p>
        <p v-else-if="problem" class="wrong" role="alert">{{ problem }}</p>
        <template v-else-if="route">
          <p class="sum"><b>{{ minutes(time) }}</b> <span>{{ distance(length) }}, приїзд о {{ arrival(time, view.now) }}</span></p>
          <ul v-if="routes.length > 1" class="roads" aria-label="Маршрути на вибір">
            <li v-for="(r, i) in routes" :key="i"><button type="button" :aria-pressed="r === route" @click="s.prefer(r)"><b>{{ minutes(r.seconds) }}</b><span>{{ r.via || (i ? 'Інша дорога' : 'Найшвидша') }}<small class="soft">{{ distance(r.length) }}</small></span></button></li>
          </ul>
          <button type="button" class="main go" @click="s.start(way)">Поїхали</button>
        </template>
        <button v-else-if="!here" type="button" class="main go" @click="s.lead">Прокласти маршрут</button>
        <div class="kinds row">
          <button v-for="w in (['car', 'foot'] as const)" :key="w" type="button" class="quiet" :aria-pressed="way === w" @click="way = w">{{ wayName[w] }}</button>
          <button v-for="(title, own) in ({ home: 'Дім', work: 'Робота' } as const)" :key="own" type="button" class="quiet" :aria-pressed="!!kept[own] && same(kept[own], target)" @click="s.call(own)">{{ title }}</button>
          <button type="button" class="quiet" @click="s.sendTarget">{{ sent || 'Надіслати' }}</button>
          <a class="quiet" :href="google" target="_blank" rel="noopener noreferrer">Google Карти</a>
        </div>
      </section>
    </Transition>

    <div v-if="sheet === 'none' && !going" class="bottom">
      <p v-if="arrived" class="done card" role="status">Ви на місці. <button type="button" class="quiet" @click="s.sendMe">{{ sent || 'Надіслати, де я' }}</button><button type="button" class="quiet" @click="(arrived = false), s.choose(null)">Гаразд</button></p>
      <div class="chips">
        <button v-if="kept.home" type="button" class="card" @click="s.choose(kept.home)">Дім</button>
        <button v-if="kept.work" type="button" class="card" @click="s.choose(kept.work)">Робота</button>
        <button v-if="kept.recent[0]" type="button" class="card" @click="s.choose(kept.recent[0])">{{ kept.recent[0].title }}</button>
      </div>
    </div>
    <a class="osm" href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>
  </div>
</template>

<style scoped>
.opening { position: fixed; inset: 0; display: grid; place-content: center; font-size: 20px; }
.map { position: fixed; inset: 0; overflow: hidden; }
canvas { display: block; width: 100%; height: 100%; touch-action: none; outline-offset: -4px; }
header { position: absolute; z-index: 2; top: max(10px, env(safe-area-inset-top)); left: 10px; right: 10px; max-width: 560px; display: flex; gap: 8px; }
.ask svg { width: 24px; flex: none; fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; }
.ask { flex: 1; display: flex; align-items: center; gap: 12px; text-align: left; padding: 0 18px; min-height: 56px; font-size: 18px; color: var(--soft); }
.town { padding: 0 16px; min-height: 56px; font-weight: 600; max-width: 42%; overflow-wrap: anywhere; line-height: 1.1; }
.state { position: absolute; z-index: 2; top: calc(max(10px, env(safe-area-inset-top)) + 64px); left: 10px; right: 10px; max-width: 560px; padding: 12px 14px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 15px; animation: down .4s cubic-bezier(.2, 1.2, .35, 1); }
@keyframes down { from { transform: translateY(-20px); opacity: 0; } }
.state p { flex: 1 1 200px; } .state.bad { background: var(--warn); color: var(--warn-ink); } .state .quiet { min-height: 42px; background: #0000001a; }
.tools { position: absolute; z-index: 2; right: 10px; top: 50%; translate: 0 -58%; display: grid; gap: 8px; }
.tools button { width: 48px; height: 48px; border-radius: 16px; display: grid; place-items: center; } .tools button:active { transform: scale(.92); }
.tools svg { width: 24px; fill: currentColor; } .tools .on { color: var(--sign); } [data-theme='dark'] .tools .on { color: #7db4ff; }
.thin, .rays { fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; }
.moon { fill: var(--card); transform: translate(9px, -9px); transition: transform .45s cubic-bezier(.3, 1.3, .5, 1); } .rays { transform-origin: center; transition: transform .45s, opacity .3s; }
.sun { transform-origin: center; transition: transform .45s; } .dark .sun { transform: scale(1.5); } .dark .moon { transform: none; } .dark .rays { transform: rotate(60deg) scale(.3); opacity: 0; }
.panel { position: absolute; z-index: 4; bottom: max(10px, env(safe-area-inset-bottom)); left: 10px; right: 10px; max-width: 560px; max-height: calc(100% - 90px); overflow-y: auto; padding: 18px; display: grid; gap: 12px; }
h2 { font-size: 22px; overflow-wrap: anywhere; }
.slim { z-index: 3; }
.cross { position: absolute; z-index: 2; left: 50%; top: 50%; width: 60px; translate: -50% -50%; pointer-events: none; fill: none; stroke: #e4002b; stroke-width: 4; stroke-linecap: round; filter: drop-shadow(0 0 2px #fff); animation: aim .5s cubic-bezier(.2, 1.4, .4, 1); }
@keyframes aim { from { transform: scale(2.4) rotate(45deg); opacity: 0; } }
.kinds { display: flex; flex-wrap: wrap; gap: 6px; } .kinds .quiet { min-height: 44px; padding: 0 13px; } .kinds [aria-pressed='true'] { background: var(--sign); color: #fff; }
/* One line that a finger moves: the map above needs the room more. */
.row { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; margin: 0 -18px; padding: 0 18px; } .row > * { flex: none; }
.shut { position: absolute; z-index: 1; top: 8px; right: 8px; width: 44px; height: 44px; display: grid; place-items: center; color: var(--soft); } .shut svg { width: 22px; } .stops { padding-right: 34px; }
a.quiet { display: inline-flex; align-items: center; text-decoration: none; }
.stops { display: grid; gap: 8px; } .stops > * { position: relative; padding-left: 26px; } .stops > *::before { content: ''; position: absolute; left: 3px; top: .45em; width: 12px; height: 12px; border-radius: 50%; background: #e4002b; }
.from { display: flex; align-items: center; gap: 8px; min-height: 36px; text-align: left; font-weight: 500; } .from span { flex: 1; overflow-wrap: anywhere; } .from button { min-height: 36px; font-size: 14px; color: var(--soft); text-decoration: underline; text-underline-offset: 4px; }
.stops .from::before { top: 12px; background: #12805c; } .stops button.from { color: var(--soft); text-decoration: underline; text-underline-offset: 4px; } .stops button.from::before { background: none; box-shadow: inset 0 0 0 2px var(--soft); }
.stops .from::after { content: ''; position: absolute; left: 8px; top: 28px; height: 18px; border-left: 2px dotted var(--soft); }
.sum b { font-size: 34px; letter-spacing: -.02em; margin-right: 8px; } .sum span { white-space: nowrap; } .wrong { color: var(--bad); }
.go { min-height: 60px; font-size: 20px; }
.roads { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(122px, 1fr); gap: 6px; overflow-x: auto; scrollbar-width: none; } .roads button { width: 100%; height: 100%; text-align: left; padding: 9px 11px; border-radius: 13px; background: var(--field); line-height: 1.2; overflow-wrap: anywhere; transition: box-shadow .2s; } .roads b { display: block; font-size: 18px; } .roads span { font-size: 13px; } .roads small { display: block; font-size: 13px; }
.roads [aria-pressed='true'] { box-shadow: inset 0 0 0 3px var(--sign); } [data-theme='dark'] .roads [aria-pressed='true'] { box-shadow: inset 0 0 0 3px #5b9bff; }
.bottom { position: absolute; z-index: 2; left: 10px; right: 10px; bottom: max(26px, env(safe-area-inset-bottom)); max-width: 560px; display: grid; gap: 8px; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; } .chips button { min-height: 48px; max-width: 100%; padding: 0 18px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .chips button:active { transform: scale(.96); }
.done { padding: 14px 16px; font-size: 18px; font-weight: 600; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.osm { position: absolute; z-index: 1; right: 6px; bottom: 3px; font-size: 11px; color: var(--ink); background: color-mix(in srgb, var(--card) 75%, transparent); padding: 1px 6px; border-radius: 6px; text-decoration: none; }
@media (min-width: 760px) { header, .state, .panel, .bottom { width: 420px; right: auto; left: 16px; } .slim { left: 16px; } }
@media (max-width: 380px) and (min-height: 481px) { .tools:not(.driving) { top: auto; bottom: 112px; translate: none; } }
@media (max-height: 480px) { .tools { top: 10px; translate: none; grid-auto-flow: column; } header { width: calc(100% - 250px); } .state { width: calc(50% - 20px); } .panel { left: auto; right: 10px; width: 46vw; max-height: calc(100% - 20px); } .bottom { width: 50vw; } .tools.driving { top: auto; bottom: 10px; left: 10px; right: auto; } }
</style>
