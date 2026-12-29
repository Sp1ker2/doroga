<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, useTemplateRef, watch } from 'vue'
import { ask } from './brain'
import { Kind } from './map/city'
import { placeName, type Found } from './map/search'
import { View } from './map/view'
import CityPicker from './parts/CityPicker.vue'
import GuideSign from './parts/GuideSign.vue'
import PlaceSearch from './parts/PlaceSearch.vue'
import * as s from './state'
import { dark, toggleTheme } from './theme'
import { same } from './kept'
import { readLink } from './link'
import { ago, distance, minutes, plural, wayName } from './words'

const { city, sheet, here, signal, away, target, way, route, shelters, chosen, problem, busy, kinds, going, arrived, facing, opening, kept, sent } = s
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
      if (going.value || sheet.value === 'pick') return
      const title = place ? place.name || placeName[place.kind]![0]!.toUpperCase() + placeName[place.kind]!.slice(1) : await ask('name', p)
      s.choose({ title: title || 'Точка на карті', note: place ? placeName[place.kind]! : '', x: p.x, y: p.y }, place?.id ?? null)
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
  })
  map.focus = g ? free() : 0.5
  if (view.follow && on) {
    if (g) map.fly({ x: on.x, y: on.y, scale: g.way === 'car' ? (g.ahead < 250 ? 1.1 : 0.6) : 1.8, bearing: (g.heading * Math.PI) / 180 }, 950)
    else if (sheet.value === 'none') map.fly({ x: on.x, y: on.y, scale: Math.max(map.camera.scale, 0.8) })
  }
  map.redraw()
}
watch([here, facing, route, target, chosen, going, dark, () => kinds.size], paint)
watch(route, async (r) => {
  await nextTick()
  if (r && !going.value) map?.fit(r.points, 0.42)
})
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
  if (sheet.value === 'route' || sheet.value === 'hide') s.choose(null)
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
const extra = [Kind.pharmacy, Kind.hospital, Kind.drink, Kind.fuel, Kind.parking]
const list = computed(() => city.value?.head.sources ?? [])
const noList = computed(() => list.value.reduce((n, x) => n + x.count, 0) < 5) // a couple of shelters from the villages around is not a list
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
        <button type="button" class="ask card" @click="sheet = 'search'">Куди їдемо?</button>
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
          <button v-for="k in extra" :key="k" type="button" class="quiet" :aria-pressed="kinds.has(k)" @click="kinds.has(k) ? kinds.delete(k) : kinds.add(k)">{{ ['', '', 'Паркінги', 'Аптеки', 'Лікарні', 'Вода', 'Заправки'][k] }}</button>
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

      <section v-else-if="sheet === 'route' && target" class="panel card" aria-label="Маршрут">
        <h2>{{ target.title }}</h2>
        <div class="ways" role="group" aria-label="Як рухатися"><button v-for="w in (['foot', 'car'] as const)" :key="w" type="button" :aria-pressed="way === w" @click="way = w">{{ wayName[w] }}</button></div>
        <p v-if="busy" class="soft">Прокладаємо…</p>
        <p v-else-if="problem" class="wrong" role="alert">{{ problem }}</p>
        <p v-else-if="route" class="sum"><b>{{ minutes(route.seconds) }}</b> {{ distance(route.length) }}</p>
        <button v-if="route" type="button" class="main" :disabled="busy" @click="s.start(way)">Поїхали</button>
        <button v-else-if="!here" type="button" class="main" @click="s.lead">Прокласти маршрут</button>
        <div class="kinds" role="group" aria-label="Запам'ятати це місце як"><button v-for="(title, own) in ({ home: 'Дім', work: 'Робота' } as const)" :key="own" type="button" class="quiet" :aria-pressed="!!kept[own] && same(kept[own], target)" @click="s.call(own)">{{ title }}</button><button type="button" class="quiet" @click="s.sendTarget">{{ sent || 'Надіслати' }}</button></div>
        <button type="button" class="quiet" @click="close">Закрити</button>
      </section>

      <section v-else-if="sheet === 'hide'" class="panel card" aria-label="Найближчі укриття">
        <h2>Найближчі укриття</h2>
        <p v-if="noList" class="note">Повного переліку укриттів для міста {{ city.head.name }} у відкритих даних немає. Тут лише метро, паркінги та те, що додали волонтери: ближче може бути інше.</p>
        <p v-if="busy" class="soft">Шукаємо найкоротший шлях…</p>
        <p v-else-if="problem" class="wrong" role="alert">{{ problem }}</p>
        <ol>
          <li v-for="(h, i) in shelters" :key="h.place.id"><button type="button" :aria-pressed="chosen === h.place.id" @click="s.aim(i)">
            <b>{{ minutes(h.route.seconds) }}</b><span>{{ h.place.name || placeName[h.place.kind] }}<small class="soft">{{ distance(h.route.length) }}<template v-if="h.place.kind !== Kind.shelter && h.place.name">, {{ placeName[h.place.kind] }}</template><template v-if="h.place.seats">, {{ h.place.seats }} {{ plural(h.place.seats, 'місце', 'місця', 'місць') }}</template><template v-if="h.place.wheels">, можна візком</template></small></span>
          </button></li>
        </ol>
        <button v-if="route" type="button" class="main alarm" @click="s.start('foot')">Ведіть мене</button>
        <button type="button" class="quiet" @click="close">Закрити</button>
        <p v-if="list.length" class="soft small">Перелік: <template v-for="(x, i) in list.slice(0, 2)" :key="x.url">{{ i ? '; ' : '' }}<a :href="x.url">{{ x.owner }}</a>, {{ new Date(x.date).toLocaleDateString('uk') }}</template><template v-if="list.length > 2"> та сусідні громади</template><template v-if="city.head.unknown">. Ще {{ city.head.unknown }} {{ plural(city.head.unknown, 'адреси', 'адрес', 'адрес') }} з переліку немає на карті</template></p>
      </section>
    </Transition>

    <div v-if="sheet === 'none' && !going" class="bottom">
      <p v-if="arrived" class="done card" role="status">Ви на місці. Бережіть себе! <button type="button" class="quiet" @click="s.sendMe">{{ sent || 'Надіслати, де я' }}</button><button type="button" class="quiet" @click="(arrived = false), s.choose(null)">Гаразд</button></p>
      <button type="button" class="main alarm big" @click="s.hide">Найближче укриття</button>
    </div>
    <a class="osm" href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>
  </div>
</template>

<style scoped>
.opening { position: fixed; inset: 0; display: grid; place-content: center; font-size: 20px; }
.map { position: fixed; inset: 0; overflow: hidden; }
canvas { display: block; width: 100%; height: 100%; touch-action: none; outline-offset: -4px; }
header { position: absolute; z-index: 2; top: max(10px, env(safe-area-inset-top)); left: 10px; right: 10px; max-width: 560px; display: flex; gap: 8px; }
.ask { flex: 1; text-align: left; padding: 0 20px; min-height: 56px; font-size: 18px; color: var(--soft); }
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
.ways { display: grid; grid-template-columns: 1fr 1fr; background: var(--field); border-radius: 14px; padding: 4px; } .ways button { min-height: 44px; border-radius: 11px; font-weight: 500; } .ways [aria-pressed='true'] { background: var(--card); font-weight: 700; box-shadow: 0 1px 5px #0003; }
.sum b { font-size: 30px; margin-right: 8px; } .wrong { color: var(--bad); }
.note { background: var(--warn); color: var(--warn-ink); border-radius: 12px; padding: 10px 12px; font-size: 15px; }
ol { overflow-y: auto; max-height: 34dvh; } li button { width: 100%; display: grid; grid-template-columns: 74px 1fr; gap: 8px; align-items: center; text-align: left; padding: 9px 10px; min-height: 56px; border-radius: 12px; line-height: 1.25; }
li button:hover { background: var(--field); } li [aria-pressed='true'] { background: var(--field); box-shadow: inset 0 0 0 2px var(--yellow); } li b { font-size: 18px; } li small { display: block; font-size: 14px; margin-top: 2px; }
.small { font-size: 13px; }
.bottom { position: absolute; z-index: 2; left: 10px; right: 10px; bottom: max(26px, env(safe-area-inset-bottom)); max-width: 560px; display: grid; gap: 8px; }
.big { min-height: 66px; font-size: 21px; border-radius: 20px; box-shadow: inset 0 0 0 2px #0002, 0 8px 26px #0004; }
.done { padding: 14px 16px; font-size: 18px; font-weight: 600; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.osm { position: absolute; z-index: 1; right: 6px; bottom: 3px; font-size: 11px; color: var(--ink); background: color-mix(in srgb, var(--card) 75%, transparent); padding: 1px 6px; border-radius: 6px; text-decoration: none; }
@media (min-width: 760px) { header, .state, .panel, .bottom { width: 420px; right: auto; left: 16px; } .slim { left: 16px; } }
@media (max-width: 380px) and (min-height: 481px) { .tools:not(.driving) { top: auto; bottom: 112px; translate: none; } }
@media (max-height: 480px) { .tools { top: 10px; translate: none; grid-auto-flow: column; } header { width: calc(100% - 250px); } .state { width: calc(50% - 20px); } .panel { left: auto; right: 10px; width: 46vw; max-height: calc(100% - 20px); } .bottom { width: 50vw; } .tools.driving { top: auto; bottom: 10px; left: 10px; right: auto; } }
</style>
