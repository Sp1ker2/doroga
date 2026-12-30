# Відкриті дані та посилання

Сервера в «Дороги» немає, але її картами може користуватися будь-яка програма. Ключ не потрібен, запити дозволено з будь-якого сайту. Файли оновлюються раз на тиждень.

## Адреси

| Адреса | Що повертає |
|---|---|
| `GET https://sp1ker2.github.io/doroga/cities/cities.json` | Перелік міст: `id`, `name`, `lat`, `lon`, `km` (радіус), `people`, `date`, `bytes` |
| `GET https://sp1ker2.github.io/doroga/cities/{id}.city` | Дороги, заборони поворотів, будинки й корисні місця одного міста |
| `https://sp1ker2.github.io/doroga/#{id}/{lat}/{lon}` | Відкриває карту на цьому місці: `#kyiv/50.45003/30.52414` |

Частина посилання після `#` не надсилається на сервер, тож місце бачить лише той, кому ви його дали.

## Усі аптеки міста на Python

```python
import gzip, json, urllib.request

data = gzip.decompress(urllib.request.urlopen('https://sp1ker2.github.io/doroga/cities/chernihiv.city').read())
size = int.from_bytes(data[4:8], 'little')
head = json.loads(data[8:8 + size])

sections, at = {}, 8 + size
for name, length in head['size'].items():
    sections[name] = data[at:at + length]
    at += length
names = sections['names'].decode().split('\n')

def numbers(section):
    n = shift = 0
    for byte in section:
        n |= (byte & 127) << shift
        shift += 7
        if byte < 128:
            yield n
            n = shift = 0

signed = lambda n: -(n + 1) // 2 if n % 2 else n // 2
r = numbers(sections['places'])
for _ in range(head['count']['places']):
    kind, x, y, name, seats, wheels = (next(r) for _ in range(6))
    if kind == 3:
        lat = head['south'] + signed(y) / head['scale']
        lon = head['west'] + signed(x) / head['scale']
        print(names[name], round(lat, 5), round(lon, 5))
```

## Формат файла

Файл стиснуто gzip. Усередині: `DRG1`, довжина заголовка (4 байти, little-endian), заголовок у JSON, далі розділи один за одним. Їхні довжини в `size`, кількість записів у `count`.

Числа записано як varint: по 7 бітів у байті, старший біт означає «далі ще є». Числа зі знаком: парне `n` це `n / 2`, непарне це `-(n + 1) / 2`. Координати відлічуються від південно-західного кута `west`, `south` у частках градуса `1 / scale`.

| Розділ | Запис |
|---|---|
| `nodes` | Перехрестя: різниця x, різниця y з попереднім (зі знаком) |
| `edges` | Дорога: різниця початку з попередньою, кінець мінус початок (зі знаком), вид, прапорці, назва, кількість проміжних точок, самі точки |
| `turns` | Заборона: різниця номера дороги з попередньою, перехрестя, дорога, куди не можна |
| `places` | Місце: вид, x, y (зі знаком), назва, місця, доступність для візка |
| `houses` | Вулиця: назва, кількість будинків, далі довжина номера, номер, різниці x і y |
| `areas`, `lines` | Вода, парки, будинки, залізниці: вид і точки |
| `names` | Назви через новий рядок. Решта розділів посилається на них за номером |

Прапорці дороги: 1 пішки, 2 автомобілем уперед, 4 автомобілем назад, 8 сходи, 16 тунель, 32 міст, 64 кільце. Види місць: 1 метро, 2 паркінг, 3 аптека, 4 лікарня, 5 питна вода, 6 пальне, 7 допомога, 8 населений пункт.

Повний приклад читання: [city.ts](../src/map/city.ts), запису: [build.py](../cities/build.py).

Дані © учасники OpenStreetMap, ліцензія ODbL: вкажіть авторів, а змінену базу публікуйте на тих самих умовах.
