#!/bin/sh
# Makes the files of the cities: sh cities/run.sh [city id…]. Without a list, all of them.
set -eu
cd "$(dirname "$0")/.."
map=cache/ukraine.osm.pbf
mkdir -p cache cities/out
[ -s $map ] || curl -fsSL -C - --retry 5 -o $map https://download.geofabrik.de/europe/ukraine-latest.osm.pbf
python3 -I cities/shelters.py cache/shelters cache/shelters.json
docker build -q -t doroga-cities cities > /dev/null
# Short queues: the country is read in parts and does not need all the memory.
exec docker run --rm --network none --user "$(id -u):$(id -g)" -v "$PWD:/w" -w /w \
  -e OSMIUM_POOL_THREADS=2 -e OSMIUM_MAX_INPUT_QUEUE_SIZE=5 -e OSMIUM_MAX_OSMDATA_QUEUE_SIZE=5 -e OSMIUM_MAX_WORK_QUEUE_SIZE=5 \
  doroga-cities python3 cities/build.py $map cities/out "$@"
