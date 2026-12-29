<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { cityList, dropCity, keptCities, type CityCard } from '../cities'
import { asked, cancel, city, enter, opening } from '../state'
import { plural } from '../words'

const emit = defineEmits<{ close: [] }>()
const list = ref<CityCard[]>([])
const kept = ref<Record<string, string>>({})
const text = ref('')
const problem = ref('')
async function load() {
  problem.value = ''
  try {
    ;[list.value, kept.value] = await Promise.all([cityList(), keptCities()])
  } catch (e) {
    problem.value = (e as Error).message
  }
}
onMounted(load)
const shown = computed(() => list.value
  .filter((c) => c.name.toLowerCase().includes(text.value.trim().toLowerCase()))
  .sort((a, b) => Number(b.id === asked.value?.city) - Number(a.id === asked.value?.city) || Number(b.id in kept.value) - Number(a.id in kept.value)))
const wanted = computed(() => list.value.find((c) => c.id === asked.value?.city)?.name)
const size = (bytes: number) => `${(bytes / 1e6).toLocaleString('uk', { maximumFractionDigits: 1 })} МБ`
async function pick(c: CityCard, again = false) {
  const open = await enter(c, again)
  kept.value = await keptCities()
  // Without this the person would learn about it only during an alert.
  if (open && !(c.id in kept.value)) opening.problem = `${c.name} відкрито, але телефон не дав його зберегти: мало місця або приватне вікно. Без інтернету карта не відкриється.`
  else if (open) emit('close')
}
async function drop(c: CityCard) {
  await dropCity(c.id)
  kept.value = await keptCities()
}
</script>

<template>
  <main>
    <section class="head">
      <svg class="road" viewBox="0 0 400 220" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
        <path class="asphalt" d="M170 0C150 60 290 80 230 130S60 170 90 230H250C230 190 340 170 330 120S220 60 214 0Z" />
        <path class="dash" d="M192 0C184 60 310 85 280 125S140 175 170 230" />
        <g class="car"><rect x="-9" y="-15" width="18" height="30" rx="6" /><rect class="glass" x="-6.5" y="-8" width="13" height="7" rx="2" /></g>
      </svg>
      <div class="sign">
        <button v-if="city" type="button" class="back" @click="emit('close')">Назад до карти</button>
        <h1>Дорога доступна для усіх</h1>
        <p>Карта, маршрут і найближче укриття, коли GPS бреше, а інтернету немає.</p>
      </div>
    </section>

    <section class="list">
      <p v-if="wanted" class="sent" role="status">Вам надіслали місце на карті. Щоб його побачити, відкрийте: {{ wanted }}.</p>
      <h2>Завантажте своє місто заздалегідь</h2>
      <p class="soft">Далі все працює без зв'язку. Ваше місце бачить лише ваш телефон.</p>
      <input v-if="list.length" v-model="text" type="search" placeholder="Знайти місто" aria-label="Знайти місто" autocomplete="off" />
      <p v-if="problem || opening.problem" class="bad" role="alert">{{ problem || opening.problem }} <button v-if="problem" type="button" class="quiet" @click="load">Повторити</button></p>
      <ul>
        <li v-for="c in shown" :key="c.id" :class="{ loading: opening.id === c.id }" :style="{ '--part': opening.part }">
          <button type="button" class="town" :disabled="!!opening.id" @click="pick(c)">
            <b>{{ c.name }}</b>
            <span class="soft">{{ opening.id === c.id ? (opening.part ? `Завантажуємо ${Math.round(opening.part * 100)}%` : 'Відкриваємо') : c.id in kept ? 'У телефоні, відкрити' : `Завантажити ${size(c.bytes)}` }}, {{ c.shelters }} {{ plural(c.shelters, 'укриття', 'укриття', 'укриттів') }}</span>
          </button>
          <button v-if="opening.id === c.id" type="button" class="quiet" @click="cancel">Скасувати</button>
          <template v-if="c.id in kept && !opening.id">
            <button v-if="kept[c.id]! < c.date" type="button" class="quiet" @click="pick(c, true)">Оновити</button>
            <button type="button" class="quiet" :aria-label="`Видалити ${c.name}`" @click="drop(c)">Видалити</button>
          </template>
        </li>
      </ul>
      <p v-if="list.length && !shown.length" class="soft">Такого міста немає. Є всі міста, які OpenStreetMap вважає великими.</p>
      <footer class="soft">
        <p>Це не офіційний сервіс і не заміна сигналу тривоги. Переліки укриттів публікують міста й доповнюють волонтери. У них бувають помилки, тож перевірте своє укриття заздалегідь.</p>
        <p>Дані: <a href="https://www.openstreetmap.org/copyright">учасники OpenStreetMap</a> і <a href="https://data.gov.ua">портал відкритих даних</a>. <a href="https://github.com/Sp1ker2/doroga">Як це зроблено</a></p>
      </footer>
    </section>
  </main>
</template>

<style scoped>
main { min-height: 100%; display: grid; grid-template-rows: auto 1fr; }
.head { position: relative; overflow: hidden; background: #8fbf7a; padding: clamp(28px, 7vh, 70px) 18px clamp(60px, 12vh, 110px); }
[data-theme='dark'] .head { background: #1d3426; }
.road { position: absolute; inset: 0; width: 100%; height: 100%; }
.asphalt { fill: #4a525e; } .dash { fill: none; stroke: #fff; stroke-width: 4; stroke-dasharray: 16 14; animation: ride 1.4s linear infinite; }
[data-theme='dark'] .asphalt { fill: #2a313b; }
@keyframes ride { to { stroke-dashoffset: 30; } }
.car { fill: var(--yellow); offset-path: path('M211 0C204 60 330 85 300 125S165 175 195 230'); offset-rotate: auto 90deg; animation: drive 9s linear infinite; }
.glass { fill: #1b2430; }
@keyframes drive { from { offset-distance: 100%; } to { offset-distance: 0%; } }
.sign { position: relative; max-width: 620px; margin: 0 auto; background: var(--sign); color: #fff; border-radius: 22px; padding: 24px 28px 26px; box-shadow: inset 0 0 0 4px var(--sign), inset 0 0 0 7px #fff, 0 14px 40px #0004; animation: rise .6s cubic-bezier(.2, 1.2, .35, 1); }
@keyframes rise { from { transform: translateY(40px) rotate(-2deg); opacity: 0; } }
h1 { font-size: clamp(30px, 7.5vw, 50px); letter-spacing: -.02em; }
.sign p { margin-top: 10px; font-size: 18px; line-height: 1.35; max-width: 34ch; }
.back { min-height: 40px; text-decoration: underline; text-underline-offset: 4px; }
.list { position: relative; width: 100%; max-width: 760px; margin: -34px auto 0; background: var(--card); border-radius: 26px 26px 0 0; padding: 26px clamp(18px, 4vw, 34px) 30px; display: grid; gap: 14px; align-content: start; }
h2 { font-size: 22px; }
input { width: 100%; min-height: 50px; border: 0; border-radius: 14px; background: var(--field); padding: 0 16px; }
ul { display: grid; }
li { position: relative; display: flex; align-items: center; gap: 8px; border-bottom: 1px solid var(--line); }
li.loading::after { content: ''; position: absolute; left: 0; bottom: -2px; height: 4px; border-radius: 2px; width: calc(var(--part) * 100%); background: var(--sign); transition: width .2s; }
.town { flex: 1; min-width: 0; text-align: left; padding: 12px 0; min-height: 60px; }
.town:disabled { opacity: 1; }
.town:hover b { text-decoration: underline; text-underline-offset: 4px; }
.town b { display: block; font-size: 18px; font-weight: 600; } .town span { font-size: 14px; }
.sent { background: var(--warn); color: var(--warn-ink); border-radius: 14px; padding: 12px 16px; font-weight: 500; }
.bad { color: var(--bad); }
footer { display: grid; gap: 8px; font-size: 14px; margin-top: 8px; }
</style>
