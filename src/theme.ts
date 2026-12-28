import { ref } from 'vue'

export const dark = ref(document.documentElement.dataset['theme'] === 'dark')
export function toggleTheme() {
  dark.value = !dark.value
  document.documentElement.dataset['theme'] = dark.value ? 'dark' : 'light'
  try { localStorage.setItem('doroga-theme', dark.value ? 'dark' : 'light') } catch { /* only for this visit */ }
}
