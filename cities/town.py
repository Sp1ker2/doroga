"""Draws a small town in the format of OpenStreetMap: tests need a map that never changes.

    python3 town.py town.osm

Twenty by twenty blocks of 100 metres near Kyiv, a river with two bridges, a
one-way street, a forbidden turn, houses with numbers, shelters.
"""

import sys
from xml.sax.saxutils import quoteattr

LAT, LON, STEP_Y, STEP_X = 50.40, 30.30, 0.000898, 0.001408  # a hundred metres
N = 20
EAST = ["Садова", "Шевченка", "Лісова", "Київська", "Паркова"]
NORTH = ["Соборна", "Франка", "Вишнева", "Сонячна", "Зелена"]


def draw() -> str:
    out: list[str] = []
    ways: list[str] = []
    ids: dict = {}

    def tags(t: dict) -> str:
        return "".join(f"<tag k={quoteattr(k)} v={quoteattr(v)}/>" for k, v in t.items())

    def node(x: float, y: float, **t: str) -> int:
        if (x, y) in ids and not t:
            return ids[x, y]
        i = len(out) + 1
        if not t:
            ids[x, y] = i
        out.append(f'<node id="{i}" version="1" lat="{LAT + y * STEP_Y:.7f}" lon="{LON + x * STEP_X:.7f}">{tags({k.replace("__", ":"): v for k, v in t.items()})}</node>')
        return i

    def way(points: list, **t: str) -> int:
        i = len(ways) + 1
        refs = "".join(f'<nd ref="{node(*p)}"/>' for p in points)
        ways.append(f'<way id="{i}" version="1">{refs}{tags({k.replace("__", ":"): v for k, v in t.items()})}</way>')
        return i

    node(10.02, 10.02, place="city", name="Тестове", name__uk="Тестове", population="120000")
    river = 7.5  # between the seventh and the eighth street
    for i in range(N + 1):
        name = f"{EAST[i % 5]} {i // 5 + 1}" if i >= 5 else f"вулиця {EAST[i]}"
        for piece in ([range(5), range(4, N + 1)] if i == 0 else [range(N + 1)]):  # a ban begins where a way ends
            way([(x, i) for x in piece], highway="primary" if i == 10 else "residential", name=name, **({"oneway": "yes"} if i == 3 else {}))
        name = f"{NORTH[i % 5]} {i // 5 + 1}" if i >= 5 else f"вулиця {NORTH[i]}"
        below, above = [(i, y) for y in range(8)], [(i, y) for y in range(8, N + 1)]
        if i in (2, 15):
            way(below, highway="secondary", name=name)
            way([(i, 7), (i, 8)], highway="secondary", name=name, bridge="yes")
            way(above, highway="secondary", name=name)
        else:
            up = way(below, highway="residential", name=name)
            if i == 4:
                fourth = up
            way(above, highway="residential", name=name)
    way([(-9, river - 0.25), (N + 9, river - 0.25), (N + 9, river + 0.25), (-9, river + 0.25), (-9, river - 0.25)], natural="water", name="Тиха")
    way([(5.1, 11.1), (6.9, 11.1), (6.9, 12.9), (5.1, 12.9), (5.1, 11.1)], leisure="park", name="Парк")
    way([(8.1, 11.1), (8.9, 11.1), (8.9, 11.9), (8.1, 11.9), (8.1, 11.1)], landuse="military", name="Не для карти")
    for x in range(N):
        for y in range(N):
            if y == 7 or (5 <= x <= 6 and 11 <= y <= 12) or (x, y) == (8, 11):
                continue
            a, b, c, d = x + 0.2, x + 0.8, y + 0.15, y + 0.4
            street = f"{EAST[y % 5]} {y // 5 + 1}" if y >= 5 else f"вулиця {EAST[y]}"
            way([(a, c), (b, c), (b, d), (a, d), (a, c)], building="yes", addr__street=street, addr__housenumber=str(2 * x + 1))
    # Two shelters: the nearer one from the middle of the bank is over the river.
    node(10.5, 8.05, amenity="shelter", shelter_type="bomb_shelter", name="За річкою")
    node(12.5, 4.05, amenity="shelter", shelter_type="bomb_shelter", name="На нашому березі", capacity="150")
    node(4.5, 10.05, amenity="pharmacy", name="Аптека на розі")
    # From Садова eastwards it is forbidden to turn left at the fourth crossing: way 1 is Садова.
    relation = f'<relation id="1" version="1"><member type="way" ref="1" role="from"/><member type="node" ref="{node(4, 0)}" role="via"/><member type="way" ref="{fourth}" role="to"/>{tags({"type": "restriction", "restriction": "no_left_turn"})}</relation>'
    return '<?xml version="1.0" encoding="UTF-8"?>\n<osm version="0.6" generator="town.py">\n' + "\n".join([*out, *ways, relation]) + "\n</osm>\n"


if __name__ == "__main__":
    with open(sys.argv[1], "w") as f:
        f.write(draw())
