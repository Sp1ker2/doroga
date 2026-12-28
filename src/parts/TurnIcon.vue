<script setup lang="ts">
import type { Turn } from '../map/roads'
defineProps<{ turn: Turn }>()
// Every arrow is a line; the head is the same and stands at its end.
const lines: Record<Turn, [path: string, x: number, y: number, angle: number]> = {
  start: ['M24 42V12', 24, 9, 0], straight: ['M24 42V12', 24, 9, 0],
  'slight-right': ['M19 42V28L31 14', 33, 11, 40], right: ['M15 42V24Q15 18 21 18H34', 38, 18, 90], 'sharp-right': ['M14 42V14L31 31', 34, 34, 135],
  'slight-left': ['M29 42V28L17 14', 15, 11, -40], left: ['M33 42V24Q33 18 27 18H14', 10, 18, -90], 'sharp-left': ['M34 42V14L17 31', 14, 34, -135],
  back: ['M33 42V20A9 9 0 0 0 15 20V32', 15, 36, 180],
  round: ['M24 44V35M24 35A10 10 0 1 1 33 21', 35, 17, 40], steps: ['M8 40H17V31H26V22H35V13H42', 0, 0, 0], under: ['M8 14H16V22H24V30H40', 0, 0, 0],
  finish: ['M14 44V8H36L30 16L36 24H14', 0, 0, 0],
}
</script>
<template>
  <svg viewBox="0 0 48 48" aria-hidden="true">
    <path class="line" :d="lines[turn][0]" pathLength="1" />
    <path v-if="lines[turn][1]" d="M0 -5L9 8H-9Z" :transform="`translate(${lines[turn][1]} ${lines[turn][2]}) rotate(${lines[turn][3]})`" />
  </svg>
</template>
<style scoped>
svg { display: block; }
path { fill: currentColor; }
.line { fill: none; stroke: currentColor; stroke-width: 6; stroke-linejoin: round; stroke-linecap: butt; stroke-dasharray: 1; animation: draw .5s ease-out backwards; }
@keyframes draw { from { stroke-dashoffset: 1; } }
</style>
