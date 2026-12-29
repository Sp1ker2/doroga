"""Makes one small file for every big city of Ukraine out of the OpenStreetMap extract.

    python3 build.py cache/ukraine.osm.pbf out/ [city id…]

The browser gets everything at once: streets that can be walked and driven,
houses with numbers, shelters. After that it needs no server and no network.
"""

import gzip
import json
import math
import re
import subprocess
import sys
from array import array
from concurrent.futures import ProcessPoolExecutor
from itertools import pairwise
from multiprocessing import get_context
from pathlib import Path

import osmium

SCALE = 1e5  # a unit of the map is about a metre

CLASS = {
    "motorway": 0, "motorway_link": 0, "trunk": 1, "trunk_link": 1, "primary": 2, "primary_link": 2,
    "secondary": 3, "secondary_link": 3, "tertiary": 4, "tertiary_link": 4,
    "residential": 5, "unclassified": 5, "living_street": 5, "road": 5, "service": 6,
    "pedestrian": 7, "footway": 8, "path": 8, "steps": 8, "cycleway": 8, "track": 9,
}  # fmt: skip
FOOT, FORWARD, BACK, STEPS, TUNNEL, BRIDGE, ROUND = (1 << i for i in range(7))
SPEED = [100, 80, 55, 50, 45, 30, 15, 0, 0, 12]  # km/h, really and not by the sign

WATER, GREEN, BUILDING = 0, 1, 2
RAIL, STREAM = 0, 1
SHELTER, METRO, PARKING, PHARMACY, HOSPITAL, DRINK, FUEL, HELP, TOWN = range(9)

NO = {"no", "private", "customers", "delivery", "permit", "military"}
TOWNS = {"city", "town", "village", "hamlet", "suburb"}  # smaller ones have names that nobody remembers
POSTS = {"bollard", "block", "jersey_barrier", "cycle_barrier", "motorcycle_barrier", "debris", "log", "chain", "turnstile", "full-height_turnstile", "kissing_gate", "stile"}
GATES = {"gate", "lift_gate", "swing_gate", "sliding_gate", "sliding_beam"}


class Writer:
    """Numbers as varints: neighbours are close to each other, so differences are short."""

    def __init__(self):
        self.data = bytearray()

    def put(self, n: int) -> None:
        while n > 127:
            self.data.append(n & 127 | 128)
            n >>= 7
        self.data.append(n)

    def signed(self, n: int) -> None:
        self.put(n * 2 if n >= 0 else -n * 2 - 1)

    def line(self, points: list, x: int = 0, y: int = 0) -> None:
        for px, py in points:
            self.signed(px - x)
            self.signed(py - y)
            x, y = px, py


class Names:
    def __init__(self):
        self.list, self.at = [""], {"": 0}

    def __call__(self, name: str) -> int:
        name = " ".join(name.split())
        if name not in self.at:
            self.at[name] = len(self.list)
            self.list.append(name)
        return self.at[name]


def called(tags) -> str:
    return tags.get("name:uk") or tags.get("name") or ""


def is_military(tags) -> bool:
    """We neither draw nor name such places, though the source has them."""
    return tags.get("landuse") == "military" or ("military" in tags and tags.get("bunker_type") != "bomb_shelter")


def place_kind(tags) -> int | None:
    if tags.get("access") in {"private", "no"} or "disused" in tags or "abandoned" in tags:
        return None
    if (
        tags.get("shelter_type") in {"bomb_shelter", "bomb", "basement"}
        or tags.get("emergency") in {"bomb_shelter", "shelter", "air_raid_shelter"}
        or tags.get("bunker_type") == "bomb_shelter"
        or tags.get("amenity") == "bomb_shelter"
    ):
        return SHELTER
    if tags.get("place") in TOWNS:
        return TOWN
    amenity = tags.get("amenity")
    if tags.get("railway") == "subway_entrance" or (tags.get("station") == "subway" and tags.get("railway") == "station"):
        return METRO
    if amenity == "parking" and tags.get("parking") == "underground":
        return PARKING
    if re.search("незламн", called(tags), re.I):
        return HELP
    return {"pharmacy": PHARMACY, "hospital": HOSPITAL, "clinic": HOSPITAL, "drinking_water": DRINK, "water_point": DRINK, "fuel": FUEL}.get(amenity)


def is_shut(tags) -> bool:
    """A car cannot pass here, whatever the road itself says."""
    may = next((tags[k] for k in ("motorcar", "motor_vehicle", "vehicle", "access") if k in tags), "")
    barrier = tags.get("barrier")
    return (barrier in POSTS and may not in {"yes", "permissive", "destination"}) or (barrier in GATES and (may in NO or tags.get("locked") == "yes"))


def road(tags) -> tuple[int, int] | None:
    """The class of a road and who may use it."""
    kind = CLASS.get(tags.get("highway", ""))
    if kind is None or is_military(tags) or tags.get("area") == "yes":
        return None
    access, foot = tags.get("access", ""), tags.get("foot", "")
    flags = 0
    if kind != 0 and foot not in NO and (access not in NO or foot in {"yes", "designated", "permissive"}):
        flags |= FOOT
    car = next((tags[k] for k in ("motorcar", "motor_vehicle", "vehicle", "access") if k in tags), "")
    if kind not in (7, 8) and car not in NO and not (kind == 6 and tags.get("service") == "emergency_access"):
        round_ = tags.get("junction") in {"roundabout", "circular"}
        oneway = tags.get("oneway", "yes" if round_ or tags.get("highway") == "motorway" else "no")
        if oneway != "-1":
            flags |= FORWARD
        if oneway in {"no", "-1", "reversible"}:
            flags |= BACK
        flags |= ROUND * round_
    if not flags:
        return None
    flags |= STEPS * (tags.get("highway") == "steps")
    flags |= TUNNEL * (tags.get("tunnel", "no") != "no") | BRIDGE * (tags.get("bridge", "no") != "no")
    return kind, flags


def simplify(points: list, tolerance: float) -> list:
    """Leaves out points that change nothing for the eye (Douglas and Peucker)."""
    if len(points) < 3:
        return points
    keep = {0, len(points) - 1}
    stack = [(0, len(points) - 1)]
    while stack:
        a, b = stack.pop()
        (ax, ay), (bx, by) = points[a], points[b]
        dx, dy = bx - ax, by - ay
        size = math.hypot(dx, dy)
        worst, at = tolerance, 0
        for i in range(a + 1, b):
            px, py = points[i][0] - ax, points[i][1] - ay
            far = abs(px * dy - py * dx) / size if size else math.hypot(px, py)
            if far > worst:
                worst, at = far, i
        if at:
            keep.add(at)
            stack += [(a, at), (at, b)]
    return [points[i] for i in sorted(keep)]


def clip(ring: list, w: int, h: int) -> list:
    """The part of a ring inside the map (Sutherland and Hodgman). A great river is cut at the edge."""
    for axis, limit, sign in ((0, 0, 1), (0, w, -1), (1, 0, 1), (1, h, -1)):
        out = []
        for i, p in enumerate(ring):
            q = ring[i - 1]
            pin, qin = (p[axis] - limit) * sign >= 0, (q[axis] - limit) * sign >= 0
            if pin != qin:
                t = (limit - q[axis]) / (p[axis] - q[axis])
                cut = [round(q[0] + (p[0] - q[0]) * t), round(q[1] + (p[1] - q[1]) * t)]
                cut[axis] = limit
                out.append(tuple(cut))
            if pin:
                out.append(p)
        ring = out
    return ring


def parts(edges: list, bit: int, size: int) -> list[int]:
    """Which connected part of the graph a node belongs to."""
    up = list(range(size))

    def top(i):
        while up[i] != i:
            up[i] = up[up[i]]
            i = up[i]
        return i

    for e in edges:
        if e["flags"] & bit:
            up[top(e["a"])] = top(e["b"])
    return [top(i) for i in range(size)]


def forbid_islands(edges: list, size: int) -> None:
    """A yard behind a fence is not connected to the city: nobody can be led from there."""
    part = parts(edges, FOOT, size)
    length: dict[int, int] = {}
    for e in edges:
        if e["flags"] & FOOT:
            length[part[e["a"]]] = length.get(part[e["a"]], 0) + 1
    most = max(length.values(), default=0)
    for e in edges:
        if e["flags"] & FOOT and length[part[e["a"]]] < most * 0.02:
            e["flags"] &= ~FOOT
    # A car needs more: a one-way street into a yard lets it in but not out.
    part = circles(edges, size)
    count: dict[int, int] = {}
    for e in edges:
        if e["flags"] & (FORWARD | BACK) and part[e["a"]] == part[e["b"]]:
            count[part[e["a"]]] = count.get(part[e["a"]], 0) + 1
    main = max(count, key=lambda k: count[k], default=-1)
    for e in edges:
        if part[e["a"]] != main or part[e["b"]] != main:
            e["flags"] &= ~(FORWARD | BACK)


def circles(edges: list, size: int) -> list[int]:
    """Parts where one can drive from everywhere to everywhere and back (Tarjan)."""
    out: list[list[int]] = [[] for _ in range(size)]
    for e in edges:
        if e["flags"] & FORWARD:
            out[e["a"]].append(e["b"])
        if e["flags"] & BACK:
            out[e["b"]].append(e["a"])
    seen, low, part = [0] * size, [0] * size, [-1] * size
    turn = 0
    path: list[int] = []
    for start in range(size):
        if seen[start]:
            continue
        turn += 1
        seen[start] = low[start] = turn
        path.append(start)
        work = [(start, iter(out[start]))]
        while work:
            node, rest = work[-1]
            for to in rest:
                if not seen[to]:
                    turn += 1
                    seen[to] = low[to] = turn
                    path.append(to)
                    work.append((to, iter(out[to])))
                    break
                if part[to] < 0:
                    low[node] = min(low[node], seen[to])
            else:
                work.pop()
                if work:
                    low[work[-1][0]] = min(low[work[-1][0]], low[node])
                if low[node] == seen[node]:
                    while part[node] < 0:
                        part[path.pop()] = node
    return part


def groups(points: list[tuple[int, int]]) -> list[list[int]]:
    """Every village has its Садова: points that are far from the others are another street."""
    cells: dict[tuple[int, int], list[int]] = {}
    for i, (x, y) in enumerate(points):
        cells.setdefault((x // 700, y // 700), []).append(i)
    out = []
    while cells:
        queue = [next(iter(cells))]
        found = cells.pop(queue[0])
        while queue:
            x, y = queue.pop()
            for near in [(x + dx, y + dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1)]:
                if near in cells:
                    found += cells.pop(near)
                    queue.append(near)
        out.append(found)
    return out


PREFIX = r"\b(вулиця|вулиці|вул|проспект|просп|пр-т|пр|бульвар|бульв|б-р|площа|пл|провулок|пров|узвіз|шосе|набережна|майдан|м|місто)\b\.?"


def bare(street: str) -> str:
    """A name of a street without its kind and signs: every source writes them in its own way."""
    s = re.sub(r"[’'ʼ`\"«»]", "", street.lower()).replace(".", ". ")
    words = re.sub(r"[.,\-–]|\(.*", " ", re.sub(PREFIX, " ", s)).split()
    return " ".join(w for w in words if len(w) > 1 or w.isdigit())  # "Франка І." and "І. Франка" are "франка"


class Addresses:
    """Finds a house by its address, or says that it cannot."""

    def __init__(self, houses: list[tuple[int, dict]], names: list[str], middle: tuple[int, int] = (0, 0), far: float = math.inf):
        self.streets: dict[str, list[dict]] = {}
        # A list of a city means the street of the city and not of a village near it.
        away = [min(math.dist(at, middle) for at in numbers.values()) for _, numbers in houses]
        nearest: dict[str, float] = {}
        for i in sorted(range(len(houses)), key=lambda i: away[i]):
            name = bare(names[houses[i][0]])
            if away[i] <= min(far, nearest.setdefault(name, away[i]) + 1500):
                self.streets.setdefault(name, []).append(houses[i][1])
        self.last: dict[str, list] = {}
        for name in self.streets:
            if name:
                self.last.setdefault(name.split()[-1], []).append(name)

    def find(self, street: str, house: str) -> tuple[int, int] | None:
        name, number = bare(street), re.sub(r"[\s\-]", "", house).upper()
        if name not in self.streets:
            # "Р. Кириченко" is "Раїси Кириченко", if there is only one such street.
            same = self.last.get(name.split()[-1] if name else "", [])
            if len(same) != 1:
                return None
            name = same[0]
        plain = re.match(r"\d+", number)
        if not plain:
            return None
        every = self.streets[name]
        exact = next((n[k] for k in (number, plain[0]) for n in every if k in n), None)
        return exact or next((at for n in every if (at := self.between(n, int(plain[0])))), None)

    @staticmethod
    def between(numbers: dict, n: int) -> tuple[int, int] | None:
        """The map does not know the house, but it knows its neighbours on the same side."""
        same = sorted((int(m[0]), at) for k, at in numbers.items() if (m := re.match(r"\d+", k)) and int(m[0]) % 2 == n % 2)
        low = max((x for x in same if x[0] < n), default=None, key=lambda x: x[0])
        high = min((x for x in same if x[0] > n), default=None, key=lambda x: x[0])
        if low and high and high[0] - low[0] <= 16 and math.dist(low[1], high[1]) < 250:
            t = (n - low[0]) / (high[0] - low[0])
            return round(low[1][0] + (high[1][0] - low[1][0]) * t), round(low[1][1] + (high[1][1] - low[1][1]) * t)
        near = [x for x in (low, high) if x and abs(x[0] - n) <= 2]
        return near[0][1] if near else None

    def parse(self, s: dict) -> tuple[int, int] | None:
        if s["street"] and s["house"]:
            return self.find(s["street"], s["house"])
        # "м. Полтава, вул. Р. Кириченко, 72"
        found = re.search(r"((?:вул|просп|пр|бульв|б-р|пл|пров|шосе|узвіз)[^,]*),?\s*(?:буд\.?\s*)?№?\s*(\d+[\s\-]?[А-Яа-яІі]?)\b", s["address"] or s["street"], re.I)
        return self.find(found[1], found[2]) if found else None


def is_here(city: str, s: dict, owner: str) -> bool:
    """Is a shelter without coordinates in this city? "Шевченка, 5" is in every town of the country."""
    name = city.lower()
    here = re.compile(rf"\b{re.escape(name)}\b")
    town = s["town"].lower()
    if re.search("[а-яіїєґ]{3}", town):
        return bool(here.search(town)) and not re.search("район|область", town)
    address = s["address"].lower()
    if re.search(r"\b(м|с|смт|сел|село|місто|селище)\b\.?\s*[а-яіїєґ]", address):
        return bool(re.search(rf"\b(м|місто)\b\.?\s*{re.escape(name)}\b", address))
    # Nothing about the town: then it is the town of those who have published the list.
    return bool(re.search(rf"\b{re.escape(name[:-1])}[а-яіїєґ]*ка міська рада", owner.lower()))


class City:
    def __init__(self, city: dict):
        self.city = city
        half = city["km"] / 111.32
        wide = half / math.cos(math.radians(city["lat"]))
        self.west, self.south = round(city["lon"] - wide, 5), round(city["lat"] - half, 5)
        self.w, self.h = round(2 * wide * SCALE), round(2 * half * SCALE)
        self.names = Names()
        self.ways: list = []
        self.areas: list = []
        self.lines: list = []
        self.places: list = []
        self.addresses: dict[int, list] = {}
        self.shut: set[int] = set()  # nodes that a car cannot pass
        self.metro: list = []  # pieces of the underground: a line and whether it is in a tunnel
        self.unknown = 0  # shelters whose address is not on the map
        self.sources: list = []
        self.bans: list = []  # turns that the signs forbid: from a way, over a node, to a way

    def xy(self, lon: float, lat: float) -> tuple[int, int]:
        return round((lon - self.west) * SCALE), round((lat - self.south) * SCALE)

    def inside(self, p: tuple[int, int]) -> bool:
        return 0 <= p[0] <= self.w and 0 <= p[1] <= self.h

    def read(self, path: str) -> None:
        for o in osmium.FileProcessor(path).with_locations().with_areas():
            tags = o.tags
            if o.is_area():
                self.area(o, tags)
            elif not len(tags):
                continue
            elif o.is_node():
                if is_shut(tags):
                    self.shut.add(o.id)
                self.point(tags, self.xy(o.location.lon, o.location.lat))
            elif o.is_way():
                self.way(o, tags)
            elif o.is_relation() and tags.get("type") == "restriction":
                self.ban(o, tags)

    def ban(self, o, tags) -> None:
        rule = tags.get("restriction") or tags.get("restriction:motorcar") or ""
        if not rule.startswith(("no_", "only_")) or "motorcar" in tags.get("except", ""):
            return
        role: dict = {"from": [], "via": [], "to": []}
        for m in o.members:
            if m.role in role:
                role[m.role].append((m.type, m.ref))
        # A ban over a whole way is rare; those over a node are nearly all.
        if len(role["via"]) == 1 and role["via"][0][0] == "n":
            self.bans += [(rule.startswith("only_"), a, role["via"][0][1], b) for _, a in role["from"] for _, b in role["to"]]

    def way(self, o, tags) -> None:
        kind = road(tags)
        if tags.get("railway") in {"subway", "light_rail"}:
            self.metro.append(([self.xy(n.lon, n.lat) for n in o.nodes if n.location.valid()], tags.get("tunnel", "no") != "no"))
        line = RAIL if tags.get("railway") in {"rail", "light_rail"} and "service" not in tags else STREAM if tags.get("waterway") in {"river", "stream", "canal"} else None
        if kind is None and line is None:
            return
        nodes = [(n.ref, self.xy(n.lon, n.lat)) for n in o.nodes if n.location.valid()]
        if kind:
            # Only the part inside the map; a road that comes back makes two.
            run: list = []
            for n in [*nodes, None]:
                if n and self.inside(n[1]):
                    run.append(n)
                    continue
                if len(run) > 1:
                    self.ways.append((*kind, self.names(called(tags)), run, o.id))
                run = []
        elif tags.get("tunnel", "no") == "no":
            points = [p for _, p in nodes]
            if any(self.inside(p) for p in points):
                self.lines.append((line, simplify([p for p in points if self.inside(p)], 1.5)))

    def area(self, o, tags) -> None:
        if is_military(tags):
            return
        if "building" in tags and tags["building"] != "no":
            kind, tolerance, least = BUILDING, 1.2, 40
        elif tags.get("natural") == "water" or tags.get("waterway") == "riverbank":
            kind, tolerance, least = WATER, 2, 200
        elif tags.get("leisure") in {"park", "garden"} or tags.get("natural") in {"wood", "scrub"} or tags.get("landuse") in {"forest", "grass", "cemetery", "recreation_ground", "meadow"}:
            kind, tolerance, least = GREEN, 3, 900
        else:
            kind = None
        name = place_kind(tags)
        if kind is None and name is None and "addr:housenumber" not in tags:
            return
        try:
            outer = [([self.xy(n.lon, n.lat) for n in ring], [[self.xy(n.lon, n.lat) for n in hole] for hole in o.inner_rings(ring)]) for ring in o.outer_rings()]
        except osmium.InvalidLocationError:
            return
        if not outer:
            return
        points = max(outer, key=lambda r: len(r[0]))[0]
        middle = (sum(p[0] for p in points) // len(points), sum(p[1] for p in points) // len(points))
        if "highway" not in tags:
            self.point(tags, middle)
        if kind is None:
            return
        for ring, holes in outer:
            shapes = []
            for points in [ring, *(holes if kind == WATER else [])]:
                points = clip(simplify(points, tolerance), self.w, self.h)
                if len(points) > 1 and points[0] == points[-1]:
                    points = points[:-1]
                size = abs(sum(points[i - 1][0] * p[1] - p[0] * points[i - 1][1] for i, p in enumerate(points))) / 2
                if len(points) > 2 and size >= least:
                    shapes.append(points)
                elif not shapes:
                    break  # without the outer line the holes mean nothing
            if shapes:
                self.areas.append((kind, shapes))

    def point(self, tags, at: tuple[int, int]) -> None:
        if not self.inside(at) or is_military(tags):
            return
        kind = place_kind(tags)
        if kind is not None:
            if kind == TOWN and not called(tags):
                return
            about = tags.get("name:uk") or tags.get("name") or tags.get("description") or ""
            seats = re.sub(r"\D.*", "", tags.get("capacity", ""))[:5]
            self.places.append((kind, at, self.names(about[:90]), int(seats or 0), tags.get("wheelchair") == "yes"))
        street, number = tags.get("addr:street"), tags.get("addr:housenumber")
        if street and number and len(number) < 12:
            self.addresses.setdefault(self.names(street), []).append((number.replace(" ", "").upper(), at))

    @property
    def houses(self) -> list[tuple[int, dict]]:
        """Streets with their houses. The same name in two villages is two streets."""
        out = []
        for name, list_ in self.addresses.items():
            for group in groups([at for _, at in list_]):
                numbers: dict = {}
                for i in group:
                    numbers.setdefault(*list_[i])
                out.append((name, numbers))
        return out

    def underground(self, at: tuple[int, int]) -> bool:
        """Half of the metro of Kyiv runs in the open: a station there protects from nothing."""
        best, deep = 300.0, False
        for points, tunnel in self.metro:
            for (ax, ay), (bx, by) in pairwise(points):
                dx, dy = bx - ax, by - ay
                size = dx * dx + dy * dy
                t = max(0.0, min(1.0, ((at[0] - ax) * dx + (at[1] - ay) * dy) / size)) if size else 0.0
                far = math.dist(at, (ax + dx * t, ay + dy * t))
                if far < best:
                    best, deep = far, tunnel
        return deep

    def official(self, lists: list[dict]) -> list[dict]:
        """Adds the shelters that the city itself has published. Returns whose lists these are."""
        self.places = [p for p in self.places if p[0] != METRO or self.underground(p[1])]
        book = Addresses(self.houses, self.names.list, (self.w // 2, self.h // 2), self.h * 0.35)
        sources = []
        for x in lists:
            count = 0
            for s in x["shelters"]:
                if s["lat"]:
                    at = self.xy(s["lon"], s["lat"])
                    if not self.inside(at):
                        continue
                else:
                    if not is_here(self.city["name"], s, x["owner"]):
                        continue
                    at = book.parse(s)
                    if not at:
                        self.unknown += 1
                        continue
                where = f"{s['street']}, {s['house']}".strip(", ") if s["street"] else re.sub(r"^\d{5},?\s*", "", s["address"])
                kind = s["kind"] if re.search("[а-яії]{4}", s["kind"], re.I) else "Укриття"
                metro = "метро" in kind.lower()
                name = (where if where.lower().startswith(kind.lower()) else f"{kind[0].upper()}{kind[1:]}, {where}").strip(", ")[:90]
                self.places.append((METRO if metro else SHELTER, at, self.names(name), min(s["seats"], 20000), s["wheels"]))
                count += 1
            if count:
                sources.append({"owner": x["owner"], "date": x["date"], "url": x["url"], "count": count})
        return sorted(sources, key=lambda s: -s["count"])[:6]

    def graph(self) -> tuple[list, list]:
        """Roads are cut where they meet: a node is a crossing or an end."""
        used: dict[int, int] = {}
        for *_, nodes, _ in self.ways:
            for i, (ref, _) in enumerate(nodes):
                used[ref] = used.get(ref, 0) + (2 if i in (0, len(nodes) - 1) else 1)
        # Neighbours on the map are neighbours in the file: it becomes a third smaller.
        place = {ref: p for *_, nodes, _ in self.ways for ref, p in nodes if used[ref] > 1}
        order = sorted(place, key=lambda r: (place[r][1] // 400, place[r][0] * (1 if place[r][1] // 400 % 2 else -1)))
        number = {ref: i for i, ref in enumerate(order)}
        edges = []
        for kind, flags, name, nodes, way in self.ways:
            start = 0
            for i in range(1, len(nodes)):
                if nodes[i][0] in number:
                    a, b = number[nodes[start][0]], number[nodes[i][0]]
                    points = simplify([p for _, p in nodes[start : i + 1]], 1)
                    if any(ref in self.shut for ref, _ in nodes[start + 1 : i]):
                        flags_here = flags & ~(FORWARD | BACK)
                    else:
                        flags_here = flags
                    if a != b or len(points) > 2:
                        edges.append({"kind": kind, "flags": flags_here, "name": name, "a": a, "b": b, "points": points, "way": way})
                    start = i
        forbid_islands(edges, len(order))
        edges = [e for e in edges if e["flags"] & (FOOT | FORWARD | BACK)]
        edges.sort(key=lambda e: (e["a"], e["b"]))
        self.turns = self.forbidden(edges, number)
        return [place[r] for r in order], edges

    def forbidden(self, edges: list, number: dict) -> list[tuple[int, int, int]]:
        """Bans as (edge, node, edge). "Only straight on" forbids all the rest."""
        at: dict[int, list[int]] = {}
        for i, e in enumerate(edges):
            for node in {e["a"], e["b"]}:
                at.setdefault(node, []).append(i)
        out = set()
        for only, a, via, b in self.bans:
            node = number.get(via)
            here = at.get(node, [])
            to = [i for i in here if edges[i]["way"] == b]
            if not to:
                continue
            for i in here:
                if edges[i]["way"] == a:
                    out |= {(i, node, j) for j in ([j for j in here if j not in to and j != i] if only else to)}
        return sorted(out)

    def pack(self, date: str) -> tuple[bytes, dict]:
        nodes, edges = self.graph()
        out = {k: Writer() for k in ("nodes", "edges", "turns", "areas", "lines", "places", "houses")}
        out["nodes"].line(nodes)
        last = 0
        for e in edges:
            w = out["edges"]
            w.put(e["a"] - last)
            last = e["a"]
            w.signed(e["b"] - e["a"])
            w.put(e["kind"])
            w.put(e["flags"])
            w.put(e["name"])
            w.put(len(e["points"]) - 2)
            w.line(e["points"][1:-1], *nodes[e["a"]])
        last = 0
        for a, node, b in self.turns:
            out["turns"].put(a - last)
            out["turns"].put(node)
            out["turns"].put(b)
            last = a
        x = y = 0
        for kind, shapes in sorted(self.areas, key=lambda a: (a[0], a[1][0][0][1] // 400, a[1][0][0][0])):
            w = out["areas"]
            w.put(kind)
            w.put(len(shapes))
            for points in shapes:
                w.put(len(points))
                w.line(points, x, y)
                x, y = points[-1]
        for kind, points in self.lines:
            if len(points) > 1:
                out["lines"].put(kind)
                out["lines"].put(len(points))
                out["lines"].line(points)
        places = self.unique_places()
        for kind, at, name, seats, wheels in places:
            out["places"].put(kind)
            out["places"].line([at])
            out["places"].put(name)
            out["places"].put(seats)
            out["places"].put(int(wheels))
        houses = self.houses
        for street, numbers in houses:
            w = out["houses"]
            w.put(street)
            w.put(len(numbers))
            x = y = 0
            for number, at in sorted(numbers.items(), key=lambda n: (int(re.match(r"\d*", n[0])[0] or 0), n[0])):
                text = number.encode()
                w.put(len(text))
                w.data += text
                w.line([at], x, y)
                x, y = at
        count = {"nodes": len(nodes), "edges": len(edges), "turns": len(self.turns), "areas": len(self.areas), "lines": sum(len(p) > 1 for _, p in self.lines), "places": len(places), "houses": len(houses)}
        sections = {k: bytes(w.data) for k, w in out.items()}
        sections["names"] = "\n".join(self.names.list).encode()
        head = {
            "id": self.city["id"], "name": self.city["name"], "date": date, "west": self.west, "south": self.south, "scale": SCALE,
            "w": self.w, "h": self.h, "speed": SPEED, "count": count, "sources": self.sources, "unknown": self.unknown, "size": {k: len(v) for k, v in sections.items()},
        }  # fmt: skip
        text = json.dumps(head, ensure_ascii=False).encode()
        data = b"DRG1" + array("I", [len(text)]).tobytes() + text + b"".join(sections.values())
        about = {
            "id": self.city["id"], "name": self.city["name"], "lat": self.city["lat"], "lon": self.city["lon"], "km": self.city["km"],
            "people": self.city["people"], "shelters": sum(p[0] == SHELTER for p in places), "metro": sum(p[0] == METRO for p in places), "date": date,
        }  # fmt: skip
        return gzip.compress(data, 9, mtime=0), about

    def unique_places(self) -> list:
        """The same shelter is often drawn twice, as a point and as a building."""
        out: list = []
        cells: dict = {}
        for p in sorted(self.places, key=lambda p: (p[0], not p[2], -p[3], p[1])):
            cell = (p[0], p[1][0] // 25, p[1][1] // 25)
            near = [q for dx in (-1, 0, 1) for dy in (-1, 0, 1) for q in cells.get((cell[0], cell[1] + dx, cell[2] + dy), [])]
            if any(math.dist(p[1], q[1]) < 20 for q in near):
                continue
            cells.setdefault(cell, []).append(p)
            out.append(p)
        return out


LATIN = dict(zip("абвгґдеєжзиіїйклмнопрстуфхцчшщьюя'’", "a b v h g d e ie zh z y i i i k l m n o p r s t u f kh ts ch sh shch  iu ia  ".split(" "), strict=False))


def latin(name: str) -> str:
    return "".join(LATIN.get(c, "-" if c in " -" else "") for c in name.lower())


def dense(path: str, folder: Path) -> str:
    """The same map with the numbers of things from 1 on.

    The real ones go up to thirteen billion, and to mark what belongs to a city
    osmium needs a bit for every number: 1.6 GB for each city. This way, 20 MB.
    """
    out = folder / "dense.osm.pbf"
    if not out.exists() or out.stat().st_mtime < Path(path).stat().st_mtime:
        half = folder / "half.osm.pbf"
        subprocess.run(["osmium", "renumber", path, "-o", str(half), "--overwrite", "--no-progress"], check=True)
        half.rename(out)
    return str(out)


def cities(path: str, folder: Path) -> list[dict]:
    found = folder / "cities.osm.pbf"
    subprocess.run(["osmium", "tags-filter", path, "n/place=city", "-o", str(found), "--overwrite", "--no-progress"], check=True)
    out = []
    for o in osmium.FileProcessor(str(found)):
        if o.is_node() and o.tags.get("place") == "city" and called(o.tags):
            people = int(re.sub(r"\D", "", o.tags.get("population", "")) or 0)
            km = 20 if people > 2e6 else 14 if people > 6e5 else 10 if people > 2e5 else 8
            out.append({"id": latin(called(o.tags)), "name": called(o.tags), "lat": round(o.location.lat, 5), "lon": round(o.location.lon, 5), "people": people, "km": km})
    return sorted(out, key=lambda c: -c["people"])


def piece(city: dict, folder: Path) -> Path:
    return folder / f"{city['id']}-{city['km']}.osm.pbf"


def cut(path: str, list_: list[dict], folder: Path) -> None:
    """One walk over the country cuts out several cities."""
    extracts = []
    for c in list_:
        b = City(c)
        extracts.append({"output": piece(c, folder).name, "bbox": [b.west, b.south, b.west + b.w / SCALE, b.south + b.h / SCALE]})
    half = folder / "half"  # files that are not finished must not look like finished ones
    half.mkdir(exist_ok=True)
    config = folder / "cut.json"
    config.write_text(json.dumps({"directory": str(half), "extracts": extracts}))
    subprocess.run(["osmium", "extract", "-c", str(config), "-s", "smart", path, "--overwrite", "--no-progress"], check=True)
    for c in list_:
        (half / piece(c, folder).name).rename(piece(c, folder))


def make(job: tuple[dict, str, str, str, str]) -> dict:
    city, source, target, date, shelters = job
    c = City(city)
    c.read(source)
    c.sources = c.official(json.loads(Path(shelters).read_text()))
    data, about = c.pack(date)
    Path(target).write_bytes(data)
    return {**about, "bytes": len(data), "unknown": c.unknown}


def main() -> None:
    path, out = sys.argv[1], Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    work = Path(path).parent / "cities"
    work.mkdir(exist_ok=True)
    info = json.loads(subprocess.run(["osmium", "fileinfo", "-j", path], check=True, capture_output=True).stdout)
    date = info["header"]["option"].get("osmosis_replication_timestamp", "")[:10]
    chosen = [c for c in cities(path, work) if not sys.argv[3:] or c["id"] in sys.argv[3:]]
    shelters = str(Path(path).parent / "shelters.json")
    path = dense(path, work)
    made = Path(path).stat().st_mtime
    fresh = [c for c in chosen if not (piece(c, work).exists() and piece(c, work).stat().st_mtime > made)]
    for i in range(0, len(fresh), 12):
        cut(path, fresh[i : i + 12], work)
    jobs = [(c, str(piece(c, work)), str(out / f"{c['id']}.city"), date, shelters) for c in chosen]
    # Not a fork: osmium has threads, and a copy of the process would wait for them for ever.
    with ProcessPoolExecutor(2, mp_context=get_context("spawn")) as pool:
        done = []
        for about in pool.map(make, jobs):
            print(f"{about['name']}: {about['bytes'] / 1e6:.1f} MB, shelters {about['shelters']}, not found {about.pop('unknown')}", flush=True)
            done.append(about)
    (out / "cities.json").write_text(json.dumps(done, ensure_ascii=False))


if __name__ == "__main__":
    main()
