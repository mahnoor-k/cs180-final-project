# Floorprint

An interactive architectural atlas for room-to-room journeys at UC Berkeley. The current prototype routes between selected rooms in Dwinelle and Wheeler, including their public entrances, campus paths, stairs, and elevators. The 3D floors are deliberately schematic.

## Run

From the repository root, use `npm start` and open `http://127.0.0.1:8002/floorprint/`. The page is static and needs no API key. Run `node --test floorprint/tests/*.test.mjs` to verify the route graph.

To rebuild the outdoor geometry after editing the included OpenStreetMap extract, run `python floorprint/scripts/build_campus.py`. The generated data is `public/floorprint/data/campus.json`.

## How it works

- `public/floorprint/data/indoor.js` contains the manually traced schematic floors and a graph of rooms, hallways, entrances, stairs, and elevators. Dijkstra's algorithm selects routes; the travel preference excludes the other vertical connector.
- `floorprint/scripts/build_campus.py` reads an OpenStreetMap extract bounded to Dwinelle Plaza. It builds simplified 3D exterior geometry and finds a path through mapped walkways between the two public entrances.
- `public/floorprint/app.js` renders each route stage as a tabletop 3D model and animates a character along the path. The small 2D diagram shows the current floor or outdoor segment.

## Sources and limits

- Outdoor map data: [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0. The included extract is from the [OpenStreetMap API](https://api.openstreetmap.org/api/0.6/map?bbox=-122.2619,37.8697,-122.2581,37.8721).
- Room numbers and general circulation patterns: [2026 Berkeley Math Tournament guide, Dwinelle and Wheeler](https://live.berkeley.mt/assets/tournament-guide.pdf#page=5).
- Entrances and access context: [UC Berkeley ODAC Dwinelle](https://odac.berkeley.edu/wayfinding/campus-buildings/dwinelle-hall) and [Wheeler](https://odac.berkeley.edu/wayfinding/campus-buildings/wheeler-hall).
- 3D rendering: [Three.js](https://threejs.org/), MIT license included with the vendored modules.

The indoor shapes are independent sketches based on public diagrams. They are not official floor plans, measured geometry, or an accessibility guarantee. Distances shown for indoor segments are schematic. The app is a research prototype, not a real-world navigation aid. Floor-plan image understanding or automatic blueprint-to-3D conversion is a future CS180 computer vision direction, not a current feature.
