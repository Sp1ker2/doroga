/** The files of the cities are kept in the browser for ever: they must open without any connection. */
export interface CityCard { id: string; name: string; lat: number; lon: number; km: number; people: number; shelters: number; metro: number; date: string; bytes: number }
/** The name of a city may come from a link that somebody sent: it must not lead to another file. */
export function url(id: string): string {
  if (!/^[a-z][a-z0-9-]{0,40}$/.test(id)) throw new Told('Такого міста немає.')
  return new URL(`cities/${id}.city`, document.baseURI).href
}

/** An error in words for people; all others are ours to repair and not theirs to read. */
export class Told extends Error {}
export const cancelled = new Error('cancelled')
const STALLED = 20_000 // without a byte

/** A private window may forbid to keep anything. Then the map works until it is closed. */
const store = () => ('caches' in window ? caches.open('doroga-cities').catch(() => null) : Promise.resolve(null))

export async function cityList(): Promise<CityCard[]> {
  const list = new URL('cities/cities.json', document.baseURI).href
  const cache = await store()
  try {
    const answer = await fetch(list, { signal: AbortSignal.timeout(6000) })
    if (!answer.ok) throw new Error()
    await cache?.put(list, answer.clone()).catch(() => {})
    return await answer.json()
  } catch {
    const kept = await cache?.match(list)
    if (!kept) throw new Told('Перелік міст не завантажився. Потрібен інтернет, але лише один раз.')
    return kept.json()
  }
}

export async function keptCities(): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const cache = await store()
  for (const r of (await cache?.keys()) ?? []) {
    const id = /\/([\w-]+)\.city$/.exec(r.url)?.[1]
    if (id) out[id] = (await cache!.match(r))?.headers.get('x-date') ?? ''
  }
  return out
}

export async function openCity(id: string): Promise<ArrayBuffer | null> {
  const kept = await (await store())?.match(url(id))
  return kept ? kept.arrayBuffer() : null
}

export async function loadCity(card: CityCard, part: (done: number) => void, stop: AbortSignal): Promise<ArrayBuffer> {
  const silent = new AbortController()
  const wait = () => setTimeout(() => silent.abort(), STALLED)
  let timer = wait()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  try {
    const answer = await fetch(url(card.id), { cache: 'no-cache', signal: AbortSignal.any([stop, silent.signal]) })
    if (!answer.ok || !answer.body) throw new Told('Місто не завантажилося. Спробуйте ще раз.')
    for (let reader = answer.body.getReader(); ; ) {
      const { done, value } = await reader.read()
      clearTimeout(timer)
      if (done) break
      timer = wait()
      chunks.push(value)
      part(Math.min(1, (size += value.length) / card.bytes))
    }
  } catch (e) {
    if (stop.aborted) throw cancelled
    throw e instanceof Told ? e : new Told(size || silent.signal.aborted ? "Зв'язок обірвався. Спробуйте ще раз." : "Немає зв'язку. Щоб завантажити місто, потрібен інтернет.")
  } finally {
    clearTimeout(timer)
  }
  const file = new Blob(chunks)
  // A half of a file must not replace a whole one. The archive knows itself whether it is whole.
  await new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer().catch(() => { throw new Told("Зв'язок обірвався. Спробуйте ще раз.") })
  // If there is no room for it, the map still opens this time.
  await (await store())?.put(url(card.id), new Response(file, { headers: { 'content-type': 'application/octet-stream', 'x-date': card.date } })).catch(() => {})
  // Asks the browser not to clean this up when the disk is full.
  void navigator.storage?.persist?.().catch(() => false)
  return file.arrayBuffer()
}

export async function dropCity(id: string) { await (await store())?.delete(url(id)) }
