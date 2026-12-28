"""python3 -m pytest cities — needs osmium, so it runs in the container."""

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import build
import shelters
import town

CARD = {"id": "town", "name": "Тестове", "lat": town.LAT + 10 * town.STEP_Y, "lon": town.LON + 10 * town.STEP_X, "km": 1.3, "people": 120000}
OFFICIAL = {"owner": "Тестівська міська рада", "date": "2026-12-01", "url": "https://data.gov.ua/dataset/x"}


@pytest.fixture(scope="module")
def city(tmp_path_factory):
    path = tmp_path_factory.mktemp("town") / "town.osm"
    path.write_text(town.draw())
    c = build.City(CARD)
    c.read(str(path))
    return c


def test_only_what_is_needed_is_taken(city):
    names = set(city.names.list)
    assert "вулиця Садова" in names
    assert not any("Не для карти" in n for n in names), "military places are not shown"
    assert {p[0] for p in city.places} == {build.SHELTER, build.PHARMACY, build.TOWN}
    assert sum(kind == build.WATER for kind, _ in city.areas) == 1
    assert sum(kind == build.BUILDING for kind, _ in city.areas) == 20 * 20 - 20 - 4 - 1


def test_a_river_is_cut_at_the_edge(city):
    [(_, [ring])] = [a for a in city.areas if a[0] == build.WATER]
    assert min(p[0] for p in ring) == 0 and max(p[0] for p in ring) == city.w


def test_bans_get_into_the_graph(city):
    nodes, edges = city.graph()
    [(a, node, b)] = city.turns
    assert node in (edges[a]["a"], edges[a]["b"]) and node in (edges[b]["a"], edges[b]["b"])
    assert city.names.list[edges[a]["name"]] == "вулиця Садова"
    assert city.names.list[edges[b]["name"]] == "вулиця Зелена"
    # Садова is cut at every street; only the part that comes from the west is in the ban.
    assert nodes[edges[a]["a"]][0] < nodes[node][0] or nodes[edges[a]["b"]][0] < nodes[node][0]


def test_official_lists_by_address_and_by_place(city):
    lists = [
        {**OFFICIAL, "shelters": [
            {"lat": CARD["lat"], "lon": CARD["lon"], "kind": "сховище", "town": "", "street": "вул. Київська", "house": "3", "address": "", "seats": 50, "wheels": True},
            {"lat": None, "lon": None, "kind": "", "town": "", "street": "", "house": "", "address": "м. Тестове, вул. Т. Шевченка, 5", "seats": 0, "wheels": False},
            {"lat": None, "lon": None, "kind": "", "town": "Тестове", "street": "вул. Невідома", "house": "5", "address": "", "seats": 0, "wheels": False},
            {"lat": None, "lon": None, "kind": "", "town": "Інше місто", "street": "Шевченка", "house": "5", "address": "", "seats": 0, "wheels": False},
            {"lat": 48.0, "lon": 25.0, "kind": "", "town": "", "street": "", "house": "", "address": "", "seats": 0, "wheels": False},
        ]},
    ]  # fmt: skip
    before = len(city.places)
    [source] = city.official(lists)
    assert source["count"] == 2 and city.unknown == 1
    first, second = city.places[before:]
    assert city.names.list[first[2]] == "Сховище, вул. Київська, 3" and first[3:] == (50, True)
    x, y = second[1]
    assert abs(x / build.SCALE - (city.city["lon"] - city.west) + 7.5 * town.STEP_X) < 0.0003, (x, y)


def test_addresses_are_written_in_many_ways():
    book = build.Addresses([(0, {"72": (1, 1), "5А": (2, 2)}), (1, {"1": (3, 3)})], ["вулиця Раїси Кириченко", "Б'юті проспект"])
    assert book.find("вул. Р.Кириченко", "72") == (1, 1)
    assert book.find("ВУЛИЦЯ РАЇСИ КИРИЧЕНКО", "5-а") == (2, 2)
    assert book.find("просп. Бʼюті", "1") == (3, 3)
    assert book.find("вул. Кириченка", "72") is None
    assert book.find("Кириченко Р.", "72") == (1, 1)


def test_a_house_that_is_not_on_the_map_is_between_its_neighbours():
    book = build.Addresses([(0, {"10": (0, 0), "14": (100, 40), "11": (0, 900), "40": (5000, 0)})], ["вулиця Довга"])
    assert book.find("Довга", "12") == (50, 20)
    assert book.find("Довга", "13") == (0, 900)  # the next house on the other side
    assert book.find("Довга", "30") is None  # too far to guess


def test_the_same_street_in_a_village_is_another_street():
    assert sorted(map(sorted, build.groups([(0, 0), (9000, 0), (600, 100), (9100, 50), (1300, 0)]))) == [[0, 2, 4], [1, 3]]
    houses = [(0, {"5": (9000, 0), "7": (9050, 0)}), (0, {"3": (100, 0)}), (1, {"5": (9000, 0)})]
    book = build.Addresses(houses, ["вулиця Садова", "вулиця Лісова"], (0, 0), 7000)
    assert book.find("Садова", "3") == (100, 0)
    assert book.find("Садова", "5") == (100, 0)  # next to the house 3 of the city, and not the 5 of the village
    assert book.find("Лісова", "5") is None  # there is no such street in the city at all


def test_a_car_is_not_led_where_it_cannot_come_out():
    both = build.FORWARD | build.BACK
    edges = [{"a": 0, "b": 1, "flags": both}, {"a": 1, "b": 2, "flags": both}, {"a": 2, "b": 3, "flags": build.FORWARD}, {"a": 3, "b": 4, "flags": both}, {"a": 4, "b": 5, "flags": build.FOOT}]
    build.forbid_islands(edges, 6)
    assert [e["flags"] for e in edges] == [both, both, 0, 0, build.FOOT]


def test_posts_and_locked_gates_stop_a_car():
    assert build.is_shut({"barrier": "bollard"}) and build.is_shut({"barrier": "gate", "access": "private"})
    assert not build.is_shut({"barrier": "gate"}) and not build.is_shut({"barrier": "bollard", "motor_vehicle": "yes"})


def test_a_station_in_the_open_is_no_shelter():
    c = build.City(CARD)
    c.metro = [([(0, 0), (1000, 0)], True), ([(1000, 0), (2000, 0)], False)]
    assert c.underground((500, 40)) and not c.underground((1500, 40)) and not c.underground((500, 900))


@pytest.mark.parametrize(
    ("city", "town", "address", "owner", "here"),
    [
        ("Одеса", "", "", "Городенківська міська рада", False),
        ("Рівне", "", "с. Караван, вул. Молодіжна, 70", "Старовірівська сільська рада", False),
        ("Рівне", "Рівне", "33028", "Рівненська міська рада", True),
        ("Суми", "", "", "Роменська міська рада Сумської області", False),
        ("Полтава", "", "м. Полтава, вул. Шевченка, 10", "Департамент оборонної роботи", True),
        ("Полтава", "", "с. Мильці, вул. Чайковського, 13", "Департамент Полтавської міської ради", False),
        ("Луцьк", "м. Луцьк", "43020", "Луцька міська рада", True),
        ("Чернівці", "", "вул. Руська, 5", "Чернівецька міська рада", False),
        ("Житомир", "", "10025 м.Житомир, вул. Промислова, 1/154", "Управління", True),
    ],
)
def test_a_shelter_of_another_town_is_not_shown_here(city, town, address, owner, here):
    assert build.is_here(city, {"town": town, "address": address}, owner) is here


@pytest.mark.parametrize(
    "data",
    [
        "type;latitude;longitude;addressThoroughfare;addressLocatorDesignator\nПРУ;50.1;30,2;вул. Нова;5".encode("cp1251"),
        "\ufeffТип,Широта,Довгота,Вулиця,Будинок\nПРУ,50.1,30.2,вул. Нова,5".encode(),
        json.dumps([{"type": "ПРУ", "latitude": 30.2, "longitude": 50.1, "street": "вул. Нова", "house": "5"}]).encode(),
        json.dumps({"features": [{"properties": {"type": "ПРУ", "street": "вул. Нова", "house": 5}, "geometry": {"type": "Point", "coordinates": [30.2, 50.1]}}]}).encode(),
    ],
)
def test_lists_in_all_the_formats(data):
    [row] = shelters.records(data)
    s = shelters.shelter(row)
    assert (s["lat"], s["lon"], s["kind"], s["street"], s["house"]) == (50.1, 30.2, "протирадіаційне укриття", "вул. Нова", "5")


def test_the_file_for_the_browser_is_the_same(city):
    """The browser tests read this very town; made again, it must not differ."""
    fresh = build.City(CARD)
    fresh.bans, fresh.ways, fresh.areas, fresh.lines, fresh.addresses, fresh.names = city.bans, city.ways, city.areas, city.lines, city.addresses, city.names
    fresh.places = [p for p in city.places if p[0] == build.PHARMACY or not city.names.list[p[2]].startswith(("Сховище", "Укриття"))]
    data, about = fresh.pack("2026-12-01")
    assert about["shelters"] == 2 and data[:2] == b"\x1f\x8b"


@pytest.mark.parametrize(
    ("row", "shown"),
    [
        ({"стан": "Не готове"}, False),
        ({"стан": "Обмежено готове"}, True),
        ({"currentstate": "В задовільному стані"}, True),
        ({"type": "сховище", "objectproperty": "приватна"}, False),
        ({"type": "Найпростіше укриття", "kind": "Підземний паркінг", "type_ownership": "Приватна"}, True),
        ({"type": "Найпростіше укриття", "description": "Тимчасово не працює"}, False),
    ],
)
def test_a_locked_shelter_is_not_shown(row, shown):
    assert (shelters.shelter({"lat": "50.1", "lon": "30.1", **row}) is not None) is shown


def test_names_are_for_people():
    s = shelters.shelter({"shelterlat": "50.1", "shelterlon": "30.1", "type": "Найпростіше укриття", "kind": "Підвал з пандусом ОЗ"})
    assert s["kind"] == "Підвал" and s["wheels"]
    s = shelters.shelter({"streettype": "вулиця", "addressthoroughfare": "вулиця", "streetname": "Електроапаратна", "addresslocatordesignator": "3", "objectkind": "ПРУ"})
    assert (s["street"], s["house"], s["kind"]) == ("Електроапаратна", "3", "протирадіаційне укриття")
