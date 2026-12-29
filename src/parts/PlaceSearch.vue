<script setup lang="ts">
import { onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { ask } from '../brain'
import type { Found } from '../map/search'
import { forgetRecent, here, kept } from '../state'

defineProps<{ label: string; hint: string }>()
const emit = defineEmits<{ pick: [Found] }>()
const text = ref('')
const found = shallowRef<Found[]>([])
const input = useTemplateRef('input')
let turn = 0
watch(text, async (t) => {
  const mine = ++turn
  const list = t.trim().length > 1 ? await ask('find', t, here.value && { x: here.value.x, y: here.value.y }) : []
  if (mine === turn) found.value = list
})
onMounted(() => input.value?.focus())
</script>

<template>
  <form role="search" @submit.prevent="found[0] && emit('pick', found[0])">
    <input ref="input" v-model="text" type="search" :aria-label="label" :placeholder="hint" autocomplete="off" enterkeyhint="search" />
    <ul v-if="!text.trim() && (kept.home || kept.work || kept.recent.length)" aria-label="Ваші місця">
      <li v-if="kept.home"><button type="button" @click="emit('pick', kept.home)"><b>Дім</b> <span class="soft">{{ kept.home.title }}</span></button></li>
      <li v-if="kept.work"><button type="button" @click="emit('pick', kept.work)"><b>Робота</b> <span class="soft">{{ kept.work.title }}</span></button></li>
      <li v-for="p in kept.recent" :key="p.x"><button type="button" @click="emit('pick', p)"><b>{{ p.title }}</b> <span class="soft">нещодавно</span></button></li>
      <li v-if="kept.recent.length"><button type="button" class="soft" @click="forgetRecent">Забути нещодавні</button></li>
    </ul>
    <ul v-if="found.length">
      <li v-for="(f, i) in found" :key="i"><button type="button" @click="emit('pick', f)"><b>{{ f.title }}</b> <span class="soft">{{ f.note }}</span></button></li>
    </ul>
    <p v-else-if="text.trim().length > 1" class="soft">Нічого не знайшли. Спробуйте лише назву вулиці, без слова «вулиця».</p>
  </form>
</template>

<style scoped>
form { display: grid; gap: 8px; min-height: 0; }
input { width: 100%; min-height: 52px; border: 0; border-radius: 14px; background: var(--field); padding: 0 16px; font-size: 17px; }
ul { overflow-y: auto; max-height: 38dvh; }
li button { width: 100%; min-height: 50px; text-align: left; padding: 7px 4px; border-bottom: 1px solid var(--line); }
li button:hover b { text-decoration: underline; text-underline-offset: 4px; }
b { font-weight: 600; } span { font-size: 14px; }
</style>
