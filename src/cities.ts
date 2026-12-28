/** The files of the cities are kept in the browser for ever: they must open without any connection. */
export interface CityCard { id: string; name: string; lat: number; lon: number; km: number; people: number; shelters: number; metro: number; date: string; bytes: number }
const STORE = 'doroga-cities'
const url = (id: string) => new URL(`cities/${id}.city`, document.baseURI).href

export async function cityList(): Promise<CityCard[]> {
  const list = new URL('cities/cities.json', document.baseURI).href
  const cache = await caches.open(STORE)
  try {
    const answer = await fetch(list, { signal: AbortSignal.timeout(6000) })
    if (!answer.ok) throw new Error()
    await cache.put(list, answer.clone())
    return await answer.json()
  } catch {
    const kept = await cache.match(list)
    if (!kept) throw new Error('Перелік міст не завантажився. Потрібен інтернет, але лише один раз.')
    return kept.json()
  }
}

export async function keptCities(): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const cache = await caches.open(STORE)
  for (const r of await cache.keys()) {
    const id = /\/([\w-]+)\.city$/.exec(r.url)?.[1]
    if (id) out[id] = (await cache.match(r))?.headers.get('x-date') ?? ''
  }
  return out
}

export async function openCity(id: string): Promise<ArrayBuffer | null> {
  const kept = await (await caches.open(STORE)).match(url(id))
  return kept ? kept.arrayBuffer() : null
}

export async function loadCity(card: CityCard, part: (done: number) => void): Promise<ArrayBuffer> {
  const answer = await fetch(url(card.id), { cache: 'no-cache' })
  if (!answer.ok || !answer.body) throw new Error('Місто не завантажилося. Спробуйте ще раз.')
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  for (let reader = answer.body.getReader(); ; ) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    part(Math.min(1, (size += value.length) / card.bytes))
  }
  // A half of a file must not replace a whole one.
  if (size !== card.bytes) throw new Error("Зв'язок обірвався. Спробуйте ще раз.")
  const file = new Blob(chunks)
  await (await caches.open(STORE)).put(url(card.id), new Response(file, { headers: { 'content-type': 'application/octet-stream', 'x-date': card.date } }))
  // Asks the browser not to clean this up when the disk is full.
  void navigator.storage?.persist?.().catch(() => false)
  return file.arrayBuffer()
}

export async function dropCity(id: string) { await (await caches.open(STORE)).delete(url(id)) }
