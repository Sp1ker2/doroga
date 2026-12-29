"""python3 -m pytest cities — needs osmium, so it runs in the container."""

import gzip
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import build
import town

CARD = {"id": "town", "name": "Тестове", "lat": town.LAT + 10 * town.STEP_Y, "lon": town.LON + 10 * town.STEP_X, "km": 1.3, "people": 120000}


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
    assert {p[0] for p in city.places} == {build.PHARMACY, build.FUEL, build.TOWN}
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


def test_the_same_street_in_a_village_is_another_street():
    assert sorted(map(sorted, build.groups([(0, 0), (9000, 0), (600, 100), (9100, 50), (1300, 0)]))) == [[0, 2, 4], [1, 3]]


def test_a_car_is_not_led_where_it_cannot_come_out():
    both = build.FORWARD | build.BACK
    edges = [{"a": 0, "b": 1, "flags": both}, {"a": 1, "b": 2, "flags": both}, {"a": 2, "b": 3, "flags": build.FORWARD}, {"a": 3, "b": 4, "flags": both}, {"a": 4, "b": 5, "flags": build.FOOT}]
    build.forbid_islands(edges, 6)
    assert [e["flags"] for e in edges] == [both, both, 0, 0, build.FOOT]


def test_posts_and_locked_gates_stop_a_car():
    assert build.is_shut({"barrier": "bollard"}) and build.is_shut({"barrier": "gate", "access": "private"})
    assert not build.is_shut({"barrier": "gate"}) and not build.is_shut({"barrier": "bollard", "motor_vehicle": "yes"})


def test_the_file_for_the_browser_is_the_same(city):
    """The browser tests read this very town; made again, it must not differ."""
    data, about = city.pack("2026-12-01")
    kept = Path(__file__).parent.parent / "e2e/cities"
    assert gzip.decompress(data) == gzip.decompress((kept / "town.city").read_bytes())
    assert json.loads((kept / "cities.json").read_text()) == [{**about, "bytes": len(data)}]
