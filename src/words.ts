import type { Step, Turn, Way } from './map/roads'

export function plural(n: number, one: string, few: string, many: string): string {
  const [d, h] = [n % 10, n % 100]
  if (d === 1 && h !== 11) return one
  return d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many
}

/** Rounded the way people say it: nobody needs "through 187 metres". */
export function round(metres: number): number {
  if (metres < 15) return 10
  if (metres < 100) return Math.round(metres / 10) * 10
  if (metres < 1000) return Math.round(metres / 50) * 50
  return Math.round(metres / 100) * 100
}
export function distance(metres: number): string {
  const m = round(metres)
  return m < 1000 ? `${m} м` : `${(m / 1000).toLocaleString('uk', { maximumFractionDigits: 1 })} км`
}
function spoken(metres: number): string {
  const m = round(metres)
  if (m < 1000) return `${m} ${plural(m, 'метр', 'метри', 'метрів')}`
  const km = m / 1000
  return Number.isInteger(km) ? `${km} ${plural(km, 'кілометр', 'кілометри', 'кілометрів')}` : `${km.toLocaleString('uk')} кілометра`
}
export function minutes(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60))
  return m < 60 ? `${m} хв` : `${Math.floor(m / 60)} год ${m % 60} хв`
}
/** When we shall be there, by the clock on the wall. */
export const arrival = (seconds: number, now = Date.now()) => new Date(now + seconds * 1000).toLocaleTimeString('uk', { hour: '2-digit', minute: '2-digit' })
export function ago(ms: number): string {
  const m = Math.round(ms / 60_000)
  return m < 1 ? 'щойно' : m < 60 ? `${m} хв тому` : 'понад годину тому'
}

const turns: Record<Turn, string> = {
  start: 'Рушайте', straight: 'Прямо', 'slight-left': 'Тримайтеся лівіше', left: 'Поверніть ліворуч', 'sharp-left': 'Круто ліворуч',
  'slight-right': 'Тримайтеся правіше', right: 'Поверніть праворуч', 'sharp-right': 'Круто праворуч', back: 'Розверніться',
  round: 'На колі', steps: 'Сходами', under: 'Підземним переходом', finish: 'Ви на місці',
}
const nth = ['', 'перший', 'другий', 'третій', 'четвертий', "п'ятий", 'шостий']
export const turnText = (s: Step, ahead = 0) => (s.turn === 'finish' && ahead > 30 ? 'До місця призначення' : s.turn === 'round' ? `На колі ${nth[Math.min(s.exit ?? 1, 6)]} з'їзд` : turns[s.turn])

/** What the voice says about a turn that is so many metres ahead. */
export function speech(step: Step, ahead: number): string {
  const what = step.turn === 'finish' ? (ahead > 30 ? 'ви приїдете на місце' : 'Ви на місці') : turnText(step) + (step.street ? `, ${step.street}` : '')
  if (ahead <= 30) return what
  return `Через ${spoken(ahead)} ${what[0]!.toLowerCase()}${what.slice(1)}`
}

/** Which way to begin, when the compass of the person is not known. */
export function side(degrees: number): string {
  return ['на північ', 'на північний схід', 'на схід', 'на південний схід', 'на південь', 'на південний захід', 'на захід', 'на північний захід'][Math.round((((degrees % 360) + 360) % 360) / 45) % 8]!
}
export const wayName: Record<Way, string> = { foot: 'Пішки', car: 'Авто' }
