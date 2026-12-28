import type { Actions } from './worker'

/** The heavy work lives in another thread, so the map never freezes under a finger. */
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
const waiting = new Map<number, { ok(v: unknown): void; no(e: Error): void }>()
let last = 0
worker.onmessage = ({ data }) => {
  const w = waiting.get(data.id)
  waiting.delete(data.id)
  if (data.error) w?.no(new Error(data.error))
  else w?.ok(data.value)
}

export function ask<K extends keyof Actions>(what: K, ...args: Parameters<Actions[K]>): Promise<Awaited<ReturnType<Actions[K]>>> {
  return new Promise((ok, no) => {
    waiting.set(++last, { ok: ok as (v: unknown) => void, no })
    worker.postMessage({ id: last, what, args })
  })
}
