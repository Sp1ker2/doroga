#!/bin/sh
# Makes the town for the browser tests again: e2e/cities/town.city.
set -eu
cd "$(dirname "$0")/.."
docker build -q -t doroga-cities cities > /dev/null
docker run --rm --network none --user "$(id -u):$(id -g)" -v "$PWD:/w" -w /w -e PYTHONDONTWRITEBYTECODE=1 doroga-cities python3 -c "
import sys, json; sys.path.insert(0, 'cities')
import build, town
from pathlib import Path
from test_build import CARD
Path('/tmp/town.osm').write_text(town.draw())
c = build.City(CARD); c.read('/tmp/town.osm')
data, about = c.pack('2026-12-01')
out = Path('e2e/cities'); out.mkdir(parents=True, exist_ok=True)
(out / 'town.city').write_bytes(data)
(out / 'cities.json').write_text(json.dumps([{**about, 'bytes': len(data)}], ensure_ascii=False))
print(len(data), about)"
