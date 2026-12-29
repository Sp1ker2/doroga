<script setup lang="ts">
import { computed } from 'vue'
import { believe, choose, confirm, going, later, mark, passed, pickup, refuse, signal, stepping, voice } from '../state'
import { arrival, distance, minutes, turnText } from '../words'
import TurnIcon from './TurnIcon.vue'

const now = computed(() => {
  const g = going.value!.guide
  return { next: g.next, after: g.after, ahead: g.ahead, left: g.left, seconds: g.seconds, waiting: g.waiting, clock: arrival(g.seconds), part: 1 - g.left / Math.max(1, g.route.length), way: g.way }
})
const blind = computed(() => signal.value !== 'good')
const how = computed(() => now.value.way === 'foot' && stepping.value ? 'GPS немає: рахуємо ваші кроки' : now.value.waiting ? (now.value.next.turn === 'finish' ? 'GPS немає: місце вже поруч' : 'GPS немає: чекаємо на вас біля повороту') : 'GPS немає: ведемо за швидкістю')
</script>

<template>
  <div class="sign" aria-live="polite">
    <Transition name="turn" mode="out-in"><TurnIcon :key="now.next.at" class="arrow" :turn="now.next.turn" /></Transition>
    <p class="what"><b v-if="now.next.at || now.ahead">{{ distance(now.ahead) }}</b><span>{{ turnText(now.next, now.ahead) }}</span><strong v-if="now.next.street">{{ now.next.street }}</strong></p>
    <p v-if="now.after && now.next.length < 150" class="then">Потім <TurnIcon :turn="now.after.turn" /> <span>{{ turnText(now.after).toLowerCase() }}</span></p>
    <i class="bar" :style="{ transform: `scaleX(${now.part})` }"></i>
  </div>
  <div class="foot card">
    <template v-if="mark">
      <p class="blind">Ви зараз на цьому місці?</p>
      <button type="button" class="main half" @click="confirm(true)">Так, я тут</button>
      <button type="button" class="quiet half" @click="confirm(false)">Ні</button>
    </template>
    <template v-else-if="signal === 'asking'">
      <p class="blind">GPS упевнено показує інше місце. Ви справді там?</p>
      <button type="button" class="main half" @click="believe">Так, я там</button>
      <button type="button" class="quiet half" @click="refuse">Ні, веди далі</button>
    </template>
    <template v-else-if="blind">
      <p class="blind">{{ how }}. Якщо ви в іншому місці, торкніться його на карті.</p>
      <button type="button" class="main alarm" :class="{ calls: now.waiting }" @click="passed">{{ now.next.turn === 'finish' ? 'Я на місці' : now.way === 'foot' ? 'Поворот позаду' : 'Проїхали поворот' }}</button>
    </template>
    <p class="left"><b>{{ minutes(now.seconds) }}</b> <span>{{ distance(now.left) }}, о {{ now.clock }}</span><small v-if="pickup" class="soft">До пасажира<template v-if="later">, потім ще {{ minutes(later.seconds) }}</template></small></p>
    <button type="button" class="quiet" :aria-pressed="voice" @click="voice = !voice">{{ voice ? 'Голос увімкнено' : 'Без голосу' }}</button>
    <button type="button" class="quiet" @click="choose(null)">Закінчити</button>
  </div>
</template>

<style scoped>
.sign { position: absolute; z-index: 3; top: max(10px, env(safe-area-inset-top)); left: 10px; right: 10px; max-width: 560px; margin: 0 auto; overflow: hidden; background: var(--sign); color: #fff; border-radius: 22px; box-shadow: inset 0 0 0 3px var(--sign), inset 0 0 0 5px #fff, 0 8px 30px #0005; padding: 16px 20px 18px; display: grid; grid-template-columns: auto 1fr; gap: 4px 16px; align-items: center; }
.arrow { width: clamp(64px, 19vw, 92px); }
.what b { display: block; font-size: clamp(34px, 10vw, 46px); line-height: 1; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: -.02em; }
.what span { display: block; font-size: 19px; font-weight: 500; margin-top: 4px; }
.what strong { display: block; font-size: 17px; font-weight: 600; color: var(--yellow); overflow-wrap: anywhere; }
.then { grid-column: 1 / -1; display: flex; align-items: center; gap: 8px; font-size: 15px; padding-top: 6px; } .then svg { width: 26px; }
.bar { position: absolute; left: 5px; right: 5px; bottom: 5px; height: 5px; background: var(--yellow); transform-origin: left; transition: transform 1s linear; border-radius: 0 3px 3px 17px; }
.turn-enter-active, .turn-leave-active { transition: transform .25s, opacity .2s; } .turn-enter-from { transform: scale(.5); opacity: 0; } .turn-leave-to { transform: translateX(-30px); opacity: 0; }
.foot { position: absolute; z-index: 3; bottom: max(10px, env(safe-area-inset-bottom)); left: 10px; right: 10px; max-width: 560px; margin: 0 auto; padding: 12px 14px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.left { flex: 1; white-space: nowrap; } .left b { font-size: 24px; margin-right: 6px; } .left small { display: block; font-size: 14px; }
.half { flex: 1 1 40%; min-height: 54px; } .blind { flex: 1 1 100%; font-size: 15px; }
.alarm { flex: 1 1 100%; font-size: 18px; } .calls { animation: call 1s ease-in-out infinite alternate; }
@keyframes call { to { box-shadow: 0 0 0 6px #ffd50055; } }
@media (max-width: 480px) { .foot .quiet { flex: 1; padding: 0 8px; font-size: 15px; } .left { flex: 1 1 100%; } }
@media (max-height: 480px) { .sign { left: 10px; right: auto; width: 46vw; max-width: none; } .foot { left: auto; width: 46vw; margin: 0; } }
</style>
