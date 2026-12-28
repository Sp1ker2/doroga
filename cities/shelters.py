"""Collects the lists of shelters that cities publish on data.gov.ua into one file.

    python3 shelters.py cache/shelters out.json

Every community publishes the same data in its own way: CSV in two encodings,
JSON, Excel, with coordinates or only with addresses. Only the lists meant for
people are taken, as their owners have published them, with an open licence.
"""

import csv
import hashlib
import io
import json
import re
import sys
import time
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from xml.etree import ElementTree

CATALOG = "https://data.gov.ua/api/3/action/package_search?rows=1000&q="
AGENT = {"User-Agent": "offline-map-builder/1.0"}
BIG = 20_000_000


def get(url: str) -> bytes:
    if not url.startswith("https://"):
        url = "https://" + url.split("://", 1)[-1]
    url = urllib.parse.quote(url, safe=":/?&=%#+,;@~!$'()*")
    with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=60) as answer:
        data = answer.read(BIG + 1)
    if len(data) > BIG:
        raise ValueError("too big")
    return data


def text(data: bytes) -> str:
    for code in ("utf-8-sig", "utf-16", "cp1251"):
        if code == "utf-16" and data[:2] not in (b"\xff\xfe", b"\xfe\xff"):
            continue
        try:
            return data.decode(code)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", "replace")


def sheet(data: bytes) -> list[list[str]]:
    """The first sheet of an Excel file. It is a zip with XML, no library is needed."""
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    book = zipfile.ZipFile(io.BytesIO(data))
    if sum(i.file_size for i in book.infolist()) > BIG * 5:
        raise ValueError("too big inside")
    shared = []
    if "xl/sharedStrings.xml" in book.namelist():
        for si in ElementTree.fromstring(book.read("xl/sharedStrings.xml")).findall("m:si", ns):
            shared.append("".join(t.text or "" for t in si.iter(f"{{{ns['m']}}}t")))
    name = min((n for n in book.namelist() if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n)), key=lambda n: int(re.sub(r"\D", "", n)))
    rows = []
    for row in ElementTree.fromstring(book.read(name)).iter(f"{{{ns['m']}}}row"):
        cells: list[str] = []
        for c in row.findall("m:c", ns):
            column = 0
            for letter in re.match(r"[A-Z]*", c.get("r", ""))[0]:
                column = column * 26 + ord(letter) - 64
            v = c.find("m:v", ns)
            value = "" if v is None else v.text or ""
            if c.get("t") == "s" and value:
                value = shared[int(value)]
            elif c.get("t") == "inlineStr":
                value = "".join(t.text or "" for t in c.iter(f"{{{ns['m']}}}t"))
            cells += [""] * (column - 1 - len(cells)) + [value]
        rows.append(cells)
    return rows


def records(data: bytes) -> list[dict]:
    """Rows of any of the formats, with names of columns in small letters."""
    if data[:2] == b"PK":
        rows = sheet(data)
    elif data.lstrip(b"\xef\xbb\xbf \r\n\t")[:1] in (b"{", b"["):
        found = json.loads(text(data))
        if isinstance(found, dict):
            found = found.get("features") or next((v for v in found.values() if isinstance(v, list)), [])
        out = []
        for r in found:
            flat = {str(k).lower(): v for k, v in (r.get("properties") or r.get("attributes") or r).items() if not isinstance(v, (dict, list))}
            point = (r.get("geometry") or {}).get("coordinates")
            if point and isinstance(point[0], (int, float)):
                flat["lon"], flat["lat"] = point[:2]
            out.append(flat)
        return out
    elif data[:4] in (b"%PDF", b"{\\rt", b"\xd0\xcf\x11\xe0") or data.lstrip()[:1] == b"<":
        return []  # for people, not for programs
    else:
        body = text(data)
        mark = max(";,\t|", key=body[:3000].count)
        rows = list(csv.reader(io.StringIO(body), delimiter=mark))
    # The names of the columns are in the row with the most different words.
    top = max(range(min(len(rows), 8)), key=lambda i: len({c for c in rows[i] if re.search("[A-Za-zА-яіїєґ]{3}", c)}), default=0)
    head = [re.sub(r"\s+", " ", c).strip().lower() for c in rows[top]] if rows else []
    return [dict(zip(head, r, strict=False)) for r in rows[top + 1 :] if any(c.strip() for c in r)]


def pick(row: dict, *names: str) -> str:
    for name in names:
        for key, value in row.items():
            if re.search(name, key) and value not in (None, "", "null", "NULL", "-", "—"):
                return str(value).strip()
    return ""


def number(s: str) -> float | None:
    found = re.search(r"-?\d+(?:[.,]\d+)?", s)
    return float(found[0].replace(",", ".")) if found else None


def shelter(row: dict) -> dict | None:
    lat, lon = number(pick(row, r"^lat", "lat$", "широт", "latitude")), number(pick(row, r"^lon", r"^lng", "lon$", "довгот", "lon[a-z]*tude"))
    if lat is None or lon is None:
        both = re.findall(r"\d{2}[.,]\d{3,}", pick(row, "координат", "coordinat", "geo", "location"))
        lat, lon = (float(b.replace(",", ".")) for b in both[:2]) if len(both) >= 2 else (None, None)
    if lat and lon and 44 < lon < 53 and 22 < lat < 41:
        lat, lon = lon, lat  # mixed up in the source
    if not (lat and lon and 44 < lat < 53 and 22 < lon < 41):
        lat = lon = None
    kind = pick(row, r"^kind$", r"^(type|shelter_?type|type_?shelter|object ?_?kind|object[ _]?type)$", r"^тип$", "тип (захисн|споруд|об)", r"^вид ")
    if closed(row, kind):
        return None
    ramp = "пандус" in kind
    kind = re.sub(r" (з пандусом|ОЗ)\b", "", kind)
    kind = {"пру": "протирадіаційне укриття", "ну": "найпростіше укриття", "найпростіші укриття": "найпростіше укриття", "протирадіаційні укриття": "протирадіаційне укриття", "сховища": "сховище"}.get(kind.lower(), kind)
    out = {
        "lat": lat, "lon": lon, "kind": kind[:80],
        "town": pick(row, r"addresspostname", "населен", "city", "місто"),
        "street": pick(row, r"^street_?name$", r"thoroughfare", "назва.*вул", r"^(?!.*тип).*вулиц", r"^(?!.*type).*street"),
        "house": pick(row, r"locatordesignator", r"^bnum", "будин", "house"),
        "address": pick(row, "адрес", "address", "місцезнаходж"),
        "seats": int(number(pick(row, "capacity", "місткіст", "вмістим", "кількість осіб", "people")) or 0),
        "wheels": pick(row, "accessib", "інклюз", "безбар", "маломоб").lower() in {"true", "1", "так", "yes", "доступно", "наявна"} or ramp,
    }  # fmt: skip
    return out if out["lat"] or out["street"] or out["address"] else None


def closed(row: dict, kind: str) -> bool:
    """A locked door is worse than a longer way: such shelters are not shown at all."""
    state = " ".join(str(v).lower() for k, v in row.items() if v and re.search("стан$|status|state$|готовн|^invalid$|description", k))
    if re.search(r"\bне ?(готов|придатн|функціону|працю|використ)|непридатн|зачинен|закрит|аварійн|зруйнован", state):
        return True
    # A real bunker of a private factory is for its workers. A private car park or a basement of a house is for all.
    owner = " ".join(str(v).lower() for k, v in row.items() if v and re.search("власн|propert|owner", k))
    return "приватн" in owner and bool(re.search("сховищ|пру|протирадіац", kind.lower()))


def newest(package: dict) -> list[dict]:
    """The latest file that a program can read; descriptions of the columns are not data."""
    files = [
        r
        for r in package["resources"]
        if re.search("csv|json|xls", (r.get("format") or "") + r["url"][-6:], re.I) and not re.search("структур|schema|structure|паспорт", (r.get("name") or "") + r["url"], re.I)
    ]
    return sorted(files, key=lambda r: r.get("last_modified") or r.get("created") or "", reverse=True)


def read(package: dict, folder: Path) -> dict:
    found: list = []
    for r in newest(package)[:4]:
        kept = folder / hashlib.sha256(r["url"].encode()).hexdigest()[:16]
        try:
            if not kept.exists() or time.time() - kept.stat().st_mtime > 6 * 86400:
                kept.write_bytes(get(r["url"]))
            found = [s for row in records(kept.read_bytes()) if (s := shelter(row))]
        except Exception as e:  # noqa: BLE001 — one broken file must not stop the others
            print(f"  {package['title'][:50]}: {type(e).__name__} {str(e)[:80]}", file=sys.stderr)
            continue
        if found:
            break
    owner = (package.get("organization") or {}).get("title", "")
    return {"owner": owner, "date": package["metadata_modified"][:10], "url": f"https://data.gov.ua/dataset/{package['id']}", "shelters": found}


def main() -> None:
    folder, target = Path(sys.argv[1]), Path(sys.argv[2])
    folder.mkdir(parents=True, exist_ok=True)
    packages = {}
    for q in ("title:укриття", "захисних споруд цивільного захисту"):
        found = json.loads(get(CATALOG + urllib.parse.quote(q)))["result"]["results"]
        packages |= {p["id"]: p for p in found if re.search("укрит|захисн.*споруд|сховищ", p["title"].lower()) and "cc" in (p.get("license_id") or "").lower()}
    with ThreadPoolExecutor(6) as pool:
        lists = [x for x in pool.map(lambda p: read(p, folder), packages.values()) if x["shelters"]]
    target.write_text(json.dumps(lists, ensure_ascii=False))
    all_ = [s for x in lists for s in x["shelters"]]
    print(f"{len(lists)} lists of {len(packages)}, {len(all_)} shelters, {sum(s['lat'] is not None for s in all_)} with coordinates")
    if len(all_) < 3000:
        # The catalog did not answer. Better last week's site than one that hides the shelters.
        sys.exit("too few shelters, something is wrong with the source")


if __name__ == "__main__":
    main()
