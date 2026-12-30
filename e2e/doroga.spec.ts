import { expect, test as base, type BrowserContext, type Page } from '@playwright/test'

/** No test may speak through the speakers of the computer it runs on. */
async function quiet(context: BrowserContext) {
  await context.addInitScript(() => Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { getVoices: () => [], cancel() {}, speak() {} } }))
  return context
}
const test = base.extend({ context: async ({ context }, use) => use(await quiet(context)) })

// The town of cities/town.py: a block is 100 metres, the corner of the streets is 0, 0.
const at = (x: number, y: number) => ({ latitude: 50.4 + y * 0.000898, longitude: 30.3 + x * 0.001408, accuracy: 8 })

/** Writes down what the phone would say aloud. */
async function listen(page: Page) {
  await page.addInitScript(() => {
    const said: string[] = []
    Object.assign(window, { said })
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { getVoices: () => [], cancel() {}, speak: (u: SpeechSynthesisUtterance) => said.push(u.text) } })
  })
}
const said = (page: Page) => page.evaluate(() => (window as unknown as { said: string[] }).said)

async function open(page: Page, x = 10, y = 5) {
  await page.context().setGeolocation(at(x, y))
  await page.goto('/')
  await page.getByRole('button', { name: /^Тестове/ }).click()
  await expect(page.getByRole('application')).toBeVisible()
}
async function choose(page: Page, text: string, title = text) {
  await page.getByRole('button', { name: 'Куди їдемо?' }).click()
  await page.getByRole('searchbox', { name: 'Куди їдемо?' }).fill(text)
  await page.getByRole('button', { name: title }).first().click()
}
const sign = (page: Page) => page.locator('.sign')

test('leads a car: left, then right, aloud, to the very end', async ({ page, context }) => {
  test.setTimeout(60_000)
  await listen(page)
  await open(page, 0.5, 2)
  // Only two streets cross the river: to the east, left over the bridge, right, left again.
  await choose(page, 'Франка 2')
  await page.getByRole('button', { name: 'Поїхали' }).click()
  await expect(sign(page)).toContainText('Поверніть ліворуч')
  await expect(sign(page)).toContainText('вулиця Вишнева')
  await expect(sign(page).locator('b')).toHaveText('150 м')
  const drive = async (points: [number, number][]) => {
    for (const [x, y] of points) {
      await context.setGeolocation(at(x, y))
      await page.waitForTimeout(1100)
    }
  }
  await drive([[0.8, 2], [1.1, 2], [1.4, 2]])
  await expect(sign(page).locator('b')).toHaveText('60 м')
  await drive([[1.7, 2]])
  expect((await said(page)).join('|')).toContain('Поверніть ліворуч, вулиця Вишнева')
  await drive([[2, 2.1], [2, 2.5]])
  await expect(sign(page)).toContainText('Поверніть праворуч')
  // The wrong way: a new route from here, without a question.
  await drive([[1.6, 3], [1.2, 3], [0.8, 3], [0.4, 3], [0.1, 3]])
  await expect.poll(async () => (await said(page)).join('|')).toContain('Ви рухаєтеся в інший бік')
  await page.getByRole('button', { name: 'Голос увімкнено' }).click()
  await expect(page.getByRole('button', { name: 'Без голосу' })).toBeVisible()
  await page.getByRole('button', { name: 'Закінчити' }).click()
  await expect(sign(page)).toHaveCount(0)
})

test('a taxi: several roads to choose from, first to the passenger, then to where they go', async ({ page, context }) => {
  test.setTimeout(60_000)
  await listen(page)
  await open(page, 5, 0)
  await choose(page, 'Франка 4', 'Франка 4')
  const panel = page.getByRole('region', { name: 'Маршрут' })
  await expect(panel).toContainText(/\d+ хв.*км, приїзд о \d\d:\d\d/s)
  const roads = page.getByRole('list', { name: 'Маршрути на вибір' }).getByRole('button')
  expect(await roads.count()).toBeGreaterThan(1)
  await expect(roads.first()).toHaveAttribute('aria-pressed', 'true')
  await roads.nth(1).click()
  await expect(roads.nth(1)).toHaveAttribute('aria-pressed', 'true')
  await expect(roads.first()).toHaveAttribute('aria-pressed', 'false')

  await page.getByRole('button', { name: 'Забрати пасажира дорогою' }).click()
  await page.getByRole('searchbox', { name: 'Адреса пасажира' }).fill('Садова Зелена')
  await page.getByRole('button', { name: 'вулиця Садова / вулиця Зелена' }).first().click()
  await expect(panel).toContainText('вулиця Садова / вулиця Зелена')
  await expect(roads).toHaveCount(0)
  await page.getByRole('button', { name: 'Поїхали' }).click()
  await expect(page.locator('.foot')).toContainText('До пасажира, потім ще')
  for (const x of [4.8, 4.5, 4.25, 4.05]) {
    await context.setGeolocation(at(x, 0))
    await page.waitForTimeout(1300)
  }
  await expect(page.getByRole('region', { name: 'Пасажир' })).toContainText('вулиця Садова / вулиця Зелена')
  expect(await said(page)).toContain('Ви на місці. Забирайте пасажира')
  await page.getByRole('button', { name: 'Пасажир сів, поїхали' }).click()
  await expect(sign(page)).toBeVisible()
  await expect(page.locator('.foot')).not.toContainText('пасажира')
})

test('without the satellites the driver touches the map, and is led from there', async ({ page, context }) => {
  await context.clearPermissions()
  await open(page)
  await page.getByRole('button', { name: 'Де я', exact: true }).click()
  await page.getByRole('searchbox').fill('Садова 1')
  await page.getByRole('button', { name: /^вулиця Садова, 1 / }).click()
  await choose(page, 'Франка 2')
  await page.getByRole('button', { name: 'Поїхали' }).click()
  await expect(page.getByText('торкніться його на карті')).toBeVisible()
  await page.waitForTimeout(1200)
  const left = () => page.locator('.left').innerText()
  await page.getByRole('application').click({ position: { x: 60, y: 330 } })
  await expect(page.getByText('Ви зараз на цьому місці?')).toBeVisible()
  await page.getByRole('button', { name: 'Ні', exact: true }).click()
  await expect(page.getByText('Ви зараз на цьому місці?')).toHaveCount(0)
  await page.waitForTimeout(400) // two touches at once make the map bigger
  await page.getByRole('application').click({ position: { x: 60, y: 330 } })
  await page.getByRole('button', { name: 'Так, я тут' }).click()
  await expect(sign(page)).toBeVisible()
  expect(await left()).toMatch(/хв/)
})

test('Google Maps is one touch away, and only then', async ({ page }) => {
  await open(page)
  await choose(page, 'Франка 2')
  const link = page.getByRole('link', { name: 'Google Карти' })
  await expect(link).toHaveAttribute('href', /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=50\.4\d+%2C30\.3\d+&travelmode=driving$/)
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
})

test('false satellites are not believed, the old place stays, the truth comes back', async ({ page, context }) => {
  await open(page, 10, 5)
  await expect(page.getByRole('status')).toHaveCount(0)
  await context.setGeolocation({ latitude: 44.6, longitude: 33.5, accuracy: 5 })
  await expect(page.getByRole('status')).toContainText(/GPS показує, що ви за \d+ км звідси. Схоже на глушіння/)
  await choose(page, 'Франка 2') // still from the good place
  await expect(page.getByRole('button', { name: 'Поїхали' })).toBeVisible()
  await page.getByRole('button', { name: 'Закрити' }).click()
  await context.setGeolocation(at(10.2, 5))
  await expect(page.getByRole('status')).toHaveCount(0)
})

test('without the satellites: a place by hand, by the address and by the crossing', async ({ page, context }) => {
  await context.clearPermissions()
  await open(page)
  await choose(page, 'Франка 2')
  await page.getByRole('button', { name: 'Прокласти маршрут' }).click()
  await expect(page.getByRole('heading', { name: 'Де ви зараз?' })).toBeVisible()
  await page.getByRole('searchbox').fill('Шевченка Соборна')
  await page.getByRole('button', { name: /Шевченка \/ .*Соборна.*перехрестя/ }).first().click()
  await expect(page.getByRole('button', { name: 'Поїхали' })).toBeVisible() // goes on with what was asked
  await page.getByRole('button', { name: 'Закрити' }).click()
  await page.getByRole('button', { name: 'Показати, де я' }).click()
  await page.getByRole('button', { name: 'Я тут' }).click()
  await expect(page.getByRole('button', { name: 'Куди їдемо?' })).toBeVisible()
})

test('satellites go silent on the way: the car is led by its speed and waits at the turn', async ({ page, context }) => {
  test.setTimeout(70_000)
  await context.clearPermissions()
  await open(page)
  await page.getByRole('button', { name: 'Де я', exact: true }).click()
  await page.getByRole('searchbox').fill('Садова 1')
  await page.getByRole('button', { name: /^вулиця Садова, 1 / }).click()
  await choose(page, 'Франка 2')
  await page.getByRole('button', { name: 'Поїхали' }).click()
  await expect(page.getByText('GPS немає: ведемо за швидкістю')).toBeVisible()
  await expect(page.getByText('GPS немає: чекаємо на вас біля повороту')).toBeVisible({ timeout: 35_000 })
  await expect(sign(page).locator('b')).toHaveText('10 м')
  const before = await sign(page).locator('strong').innerText()
  await page.getByRole('button', { name: 'Проїхали поворот' }).click()
  await expect(sign(page).locator('strong')).not.toHaveText(before)
})

test('on foot without the satellites the steps are counted', async ({ page, context }) => {
  await open(page, 10, 5)
  await choose(page, 'Садова Вишнева', 'Садова 2 / Вишнева 3')
  await page.getByRole('button', { name: 'Пішки' }).click()
  // A walk to the east: two steps in a second, as the sensors of a phone tell about it.
  await page.evaluate(() => {
    let t = 0
    setInterval(() => {
      t += 16
      dispatchEvent(Object.assign(new Event('deviceorientationabsolute'), { alpha: 270, beta: 20, gamma: 0, absolute: true }))
      dispatchEvent(Object.assign(new Event('devicemotion'), { accelerationIncludingGravity: { x: 0, y: 0, z: 9.81 + 2.8 * Math.sin((2 * Math.PI * t) / 500) } }))
    }, 16)
  })
  await page.getByRole('button', { name: 'Поїхали' }).click()
  await context.setGeolocation({ latitude: 44.6, longitude: 33.5, accuracy: 5 })
  await expect(page.getByText('рахуємо ваші кроки')).toBeVisible()
  const left = async () => parseInt(await page.locator('.left span').innerText())
  const start = await left()
  await expect.poll(left, { timeout: 25_000 }).toBeLessThan(start - 5)
})

test('home and the last places are remembered in the phone', async ({ page }) => {
  await open(page)
  await choose(page, 'Франка 2')
  const home = page.getByRole('button', { name: 'Дім', exact: true })
  await home.click()
  await expect(home).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Закрити' }).click()
  await page.reload()
  await page.getByRole('button', { name: 'Куди їдемо?' }).click()
  await page.getByRole('button', { name: /^Дім/ }).click()
  await expect(page.getByRole('button', { name: 'Поїхали' })).toBeVisible()
  await home.click() // forgets
  await page.getByRole('button', { name: 'Поїхали' }).click()
  await page.getByRole('button', { name: 'Закінчити' }).click()
  await page.getByRole('button', { name: 'Куди їдемо?' }).click()
  await expect(page.getByRole('list', { name: 'Ваші місця' })).toContainText('нещодавно')
  await expect(page.getByRole('button', { name: /^Дім/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Забути нещодавні' }).click()
  await expect(page.getByRole('list', { name: 'Ваші місця' })).toHaveCount(0)
})

test('a place is sent by a link and opens on another phone', async ({ page, browser }) => {
  await page.addInitScript(() => Object.assign(window, { sent: '' }) && Object.defineProperty(navigator, 'share', { value: async (d: ShareData) => { Object.assign(window, { sent: d.text }) } }))
  await open(page)
  await expect(page.getByText('Шукаємо, де ви')).toHaveCount(0)
  await page.getByRole('button', { name: 'Куди їдемо?' }).click()
  await page.getByRole('button', { name: 'Надіслати, де я' }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { sent: string }).sent)).toMatch(/^Я тут: .+, Тестове\. http.+#town\/50\.\d{5}\/30\.\d{5}$/)
  const link = (await page.evaluate(() => (window as unknown as { sent: string }).sent)).split(' ').at(-1)!

  const other = await (await quiet(await browser.newContext({ serviceWorkers: 'block' }))).newPage()
  const asked: string[] = []
  other.on('request', (r) => asked.push(r.url()))
  await other.goto(link)
  await expect(other.getByRole('status')).toContainText('Вам надіслали місце на карті')
  await other.getByRole('button', { name: /^Тестове/ }).click()
  await expect(other.getByRole('region', { name: 'Маршрут' })).toBeVisible()
  expect(new URL(other.url()).hash).toBe('')
  expect(asked.filter((u) => /50\.4|30\.3/.test(u.replace(/#.*/, '')))).toEqual([])
  // The city is in the phone now: the next link opens at once.
  await other.goto('about:blank')
  await other.goto(link)
  await expect(other.getByRole('region', { name: 'Маршрут' })).toBeVisible()
  await other.context().close()
})

test('a computer that stands still has not lost anything', async ({ page }) => {
  await open(page)
  await page.waitForTimeout(16_000)
  await expect(page.getByRole('status')).toHaveCount(0)
})

test('a phone that hears nothing says so', async ({ browser }) => {
  const context = await quiet(await browser.newContext({ hasTouch: true, isMobile: true, serviceWorkers: 'block', viewport: { width: 390, height: 844 }, geolocation: at(10, 5), permissions: ['geolocation'] }))
  const page = await context.newPage()
  await open(page)
  await expect(page.getByRole('status')).toContainText('GPS мовчить', { timeout: 25_000 })
  await context.close()
})

test('nobody says that we have come, if we have not moved', async ({ page, context }) => {
  test.setTimeout(90_000)
  await listen(page)
  await context.clearPermissions()
  await open(page)
  await page.getByRole('button', { name: 'Де я', exact: true }).click()
  await page.getByRole('searchbox').fill('Садова 1')
  await page.getByRole('button', { name: /^вулиця Садова, 1 / }).click()
  await choose(page, 'Садова Соборна', 'вулиця Садова / вулиця Соборна')
  await page.getByRole('button', { name: 'Поїхали' }).click()
  await expect(page.getByRole('button', { name: 'Я на місці' })).toBeVisible({ timeout: 50_000 })
  await expect(page.getByText('місце вже поруч')).toBeVisible({ timeout: 50_000 })
  await page.waitForTimeout(3000)
  await expect(sign(page)).toBeVisible()
  expect(await said(page)).not.toContain('Ви на місці')
  await page.getByRole('button', { name: 'Я на місці' }).click()
  await expect(page.getByText('Ви на місці.')).toBeVisible()
})

test('a false place near by: the person is asked on the way, and decides', async ({ page, context }) => {
  test.setTimeout(60_000)
  await open(page, 10, 5)
  await choose(page, 'Франка 2')
  await page.getByRole('button', { name: 'Поїхали' }).click()
  await expect(sign(page)).toBeVisible()
  const street = await sign(page).locator('strong').innerText()
  for (let i = 0; i < 24 && !(await page.getByText('Ви справді там?').isVisible()); i++) {
    await context.setGeolocation(at(10 + i / 100, 1)) // four hundred metres away at once
    await page.waitForTimeout(1000)
  }
  await expect(page.getByText('Ви справді там?')).toBeVisible()
  await expect(sign(page).locator('strong')).toHaveText(street)
  await page.getByRole('button', { name: 'Ні, веди далі' }).click()
  await expect(page.getByText('Ви справді там?')).toHaveCount(0)
  await expect(sign(page)).toBeVisible()
})

test('a download that is cut off or forbidden says so in human words', async ({ page }) => {
  await page.route('**/cities/town.city', async (r) => {
    const whole = await (await r.fetch()).body()
    await r.fulfill({ body: whole.subarray(0, whole.length / 2) })
  })
  await page.goto('/')
  await page.getByRole('button', { name: /^Тестове/ }).click()
  await expect(page.getByRole('alert')).toContainText("Зв'язок обірвався")
  await page.unroute('**/cities/town.city')
  await page.addInitScript(() => { CacheStorage.prototype.open = () => Promise.reject(new DOMException('Access to storage is not allowed', 'SecurityError')) })
  await page.reload()
  await page.getByRole('button', { name: /^Тестове/ }).click()
  await expect(page.getByRole('alert')).toContainText('не дав його зберегти')
  await page.getByRole('button', { name: 'Назад до карти' }).click()
  await expect(page.getByRole('application')).toBeVisible()
})

test('works without any connection after the first visit', async ({ browser }) => {
  const context = await quiet(await browser.newContext({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 }, geolocation: at(10, 5), permissions: ['geolocation'] }))
  const page = await context.newPage()
  await open(page)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await context.setOffline(true)
  await page.reload()
  await choose(page, 'Франка 2')
  await page.getByRole('button', { name: 'Поїхали' }).click()
  await expect(sign(page)).toBeVisible()
  await context.close()
})

test('the place never leaves the phone', async ({ page }) => {
  const sent: string[] = []
  page.on('request', (r) => sent.push(`${r.method()} ${r.url()} ${r.postData() ?? ''}`))
  await open(page)
  await choose(page, 'Франка 2')
  await page.getByRole('button', { name: 'Поїхали' }).click()
  await expect(sign(page)).toBeVisible()
  expect(sent.filter((s) => !/^GET (http:\/\/localhost:8131\/[\w./-]*|data:|blob:)/.test(s))).toEqual([])
  expect(sent.join()).not.toMatch(/50\.4|30\.3/)
})

for (const [width, height] of [[320, 568], [390, 844], [844, 390], [768, 1024], [1440, 900]] as const) {
  test(`nothing is cut off at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const check = async (what: string) => {
      await page.waitForTimeout(500)
      const bad = await page.evaluate(() => {
        const out: string[] = []
        if (document.documentElement.scrollWidth > innerWidth) out.push('the page is wider than the screen')
        for (const b of document.querySelectorAll<HTMLElement>('.map button')) {
          const r = b.getBoundingClientRect()
          if (!r.width || b.closest('.panel, ol, ul')) continue
          if (r.left < 0 || r.right > innerWidth + 1 || r.top < 0 || r.bottom > innerHeight + 1) out.push(`outside: ${b.innerText || b.ariaLabel}`)
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
          if (top && !b.contains(top) && !top.closest('.panel')) out.push(`covered: ${b.innerText || b.ariaLabel}`)
        }
        return out
      })
      expect(bad, what).toEqual([])
    }
    await open(page)
    await check('the map')
    await choose(page, 'Франка 4', 'Франка 4')
    await expect(page.getByRole('list', { name: 'Маршрути на вибір' })).toBeVisible()
    await check('the route')
    await page.getByRole('button', { name: 'Поїхали' }).click()
    await check('on the way')
  })
}
