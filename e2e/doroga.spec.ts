import { expect, test, type Page } from '@playwright/test'

// The town of cities/town.py: a block is 100 metres, the corner of the streets is 0, 0.
const at = (x: number, y: number) => ({ latitude: 50.4 + y * 0.000898, longitude: 30.3 + x * 0.001408, accuracy: 8 })

/** Writes down what the phone would say aloud. */
async function listen(page: Page) {
  await page.addInitScript(() => {
    const said: string[] = []
    Object.assign(window, { said })
    Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => [], cancel() {}, speak: (u: SpeechSynthesisUtterance) => said.push(u.text) } })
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
  await page.getByRole('button', { name: 'Авто' }).click()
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

test('the nearest shelter is on our bank, though another one is closer by the straight line', async ({ page }) => {
  await open(page, 10.5, 6)
  await page.getByRole('button', { name: 'Найближче укриття' }).click()
  const list = page.getByRole('region', { name: 'Найближчі укриття' }).getByRole('listitem')
  await expect(list.first()).toContainText('На нашому березі')
  await expect(list.first()).toContainText('150 місць')
  await expect(list).toHaveCount(2)
  await expect(page.getByText('у відкритих даних немає')).toBeVisible() // honest about the data
  await page.getByRole('button', { name: 'Ведіть мене' }).click()
  await expect(sign(page)).toBeVisible()
})

test('false satellites are not believed, the old place stays, the truth comes back', async ({ page, context }) => {
  await open(page, 10, 5)
  await expect(page.getByRole('status')).toHaveCount(0)
  await context.setGeolocation({ latitude: 44.6, longitude: 33.5, accuracy: 5 })
  await expect(page.getByRole('status')).toContainText(/GPS показує, що ви за \d+ км звідси. Схоже на глушіння/)
  await page.getByRole('button', { name: 'Найближче укриття' }).click() // still from the good place
  await expect(page.getByRole('listitem').first()).toContainText('На нашому березі')
  await page.getByRole('button', { name: 'Закрити' }).click()
  await context.setGeolocation(at(10.2, 5))
  await expect(page.getByRole('status')).toHaveCount(0)
})

test('without the satellites: a place by hand, by the address and by the crossing', async ({ page, context }) => {
  await context.clearPermissions()
  await open(page)
  await page.getByRole('button', { name: 'Найближче укриття' }).click()
  await expect(page.getByRole('heading', { name: 'Де ви зараз?' })).toBeVisible()
  await page.getByRole('searchbox').fill('Шевченка Соборна')
  await page.getByRole('button', { name: /Шевченка \/ .*Соборна.*перехрестя/ }).first().click()
  await expect(page.getByRole('listitem').first()).toContainText('На нашому березі') // goes on with what was asked
  await page.getByRole('button', { name: 'Закрити' }).click()
  await page.getByRole('button', { name: 'Показати, де я' }).click()
  await page.getByRole('button', { name: 'Я тут' }).click()
  await expect(page.getByRole('button', { name: 'Найближче укриття' })).toBeVisible()
})

test('satellites go silent on the way: the car is led by its speed and waits at the turn', async ({ page, context }) => {
  test.setTimeout(70_000)
  await context.clearPermissions()
  await open(page)
  await page.getByRole('button', { name: 'Де я', exact: true }).click()
  await page.getByRole('searchbox').fill('Садова 1')
  await page.getByRole('button', { name: /^вулиця Садова, 1 / }).click()
  await choose(page, 'Франка 2')
  await page.getByRole('button', { name: 'Авто' }).click()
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
  await page.getByRole('button', { name: 'Найближче укриття' }).click()
  // A walk to the east: two steps in a second, as the sensors of a phone tell about it.
  await page.evaluate(() => {
    let t = 0
    setInterval(() => {
      t += 16
      dispatchEvent(Object.assign(new Event('deviceorientationabsolute'), { alpha: 270, beta: 20, gamma: 0, absolute: true }))
      dispatchEvent(Object.assign(new Event('devicemotion'), { accelerationIncludingGravity: { x: 0, y: 0, z: 9.81 + 2.8 * Math.sin((2 * Math.PI * t) / 500) } }))
    }, 16)
  })
  await page.getByRole('button', { name: 'Ведіть мене' }).click()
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

  const other = await (await browser.newContext({ serviceWorkers: 'block' })).newPage()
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
  const context = await browser.newContext({ hasTouch: true, isMobile: true, serviceWorkers: 'block', viewport: { width: 390, height: 844 }, geolocation: at(10, 5), permissions: ['geolocation'] })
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
  await expect(page.getByText('Бережіть себе')).toBeVisible()
})

test('a false place near by: the person is asked on the way, and decides', async ({ page, context }) => {
  test.setTimeout(60_000)
  await open(page, 10, 5)
  await page.getByRole('button', { name: 'Найближче укриття' }).click()
  await page.getByRole('button', { name: 'Ведіть мене' }).click()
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
  const context = await browser.newContext({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 }, geolocation: at(10, 5), permissions: ['geolocation'] })
  const page = await context.newPage()
  await open(page)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('button', { name: 'Найближче укриття' }).click()
  await expect(page.getByRole('listitem').first()).toContainText('На нашому березі')
  await page.getByRole('button', { name: 'Ведіть мене' }).click()
  await expect(sign(page)).toBeVisible()
  await context.close()
})

test('the place never leaves the phone', async ({ page }) => {
  const sent: string[] = []
  page.on('request', (r) => sent.push(`${r.method()} ${r.url()} ${r.postData() ?? ''}`))
  await open(page)
  await page.getByRole('button', { name: 'Найближче укриття' }).click()
  await expect(page.getByRole('listitem').first()).toBeVisible()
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
    await page.getByRole('button', { name: 'Найближче укриття' }).click()
    await expect(page.getByRole('listitem').first()).toBeVisible()
    await check('shelters')
    await page.getByRole('button', { name: 'Ведіть мене' }).click()
    await check('on the way')
  })
}
