// Before the first picture, so that the page does not blink.
let kept = null
try { kept = localStorage.getItem('doroga-theme') } catch { /* storage is blocked */ }
document.documentElement.dataset.theme = kept ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
