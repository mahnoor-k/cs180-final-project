# Floorprint

An isometric 3D map of Berkeley's main campus. You can plot outdoor walking routes among 123 mapped buildings on and near campus and walk into selected Dwinelle and Wheeler rooms. Their 3D floors are deliberately schematic.

## Run

From the repository root, use `npm start` and open `http://127.0.0.1:8002/floorprint/`. The page is static and needs no API key. Run `node --test floorprint/tests/*.test.mjs` to verify the route graph.

The default view is the isometric campus map, with aerial imagery, modeled buildings, and landmark labels. Drag to pan, scroll to zoom, and Shift-drag to rotate. Pick any listed building or a supported room in the route planner. The bottom strip jumps among route segments. **Campus map** returns to the overview; **Walk view** enters a route. Outdoor routes open in an elevated follow view so the path and surrounding buildings stay visible; **Eye level** switches to a ground view. Press **W/S** or the up/down arrow keys to move along the route and **A/D** or drag to look around. **Auto walk** plays the journey. A location card and moving dot on the mini map show progress. Stairs and elevators have separate transition scenes.

To rebuild the outdoor geometry after editing the included OpenStreetMap extract, run `python floorprint/scripts/build_campus.py`. The generated data is `public/floorprint/data/campus.json`. Run `python floorprint/scripts/build_aerial.py` to refresh the NAIP image. To refresh the bundled elevation grid from USGS 3DEP, install Pillow and NumPy and run `python floorprint/scripts/build_terrain.py`; this writes `public/floorprint/data/campus-terrain.json`.

## How it works

- `public/floorprint/data/indoor.js` contains the manually traced schematic floors and a graph of rooms, hallways, entrances, stairs, and elevators. Dijkstra's algorithm selects routes; the travel preference excludes the other vertical connector.
- `floorprint/scripts/build_campus.py` reads an OpenStreetMap extract covering the Berkeley main campus and nearby streets. It builds 3D exterior geometry and a connected walking graph. Building destinations are snapped to that graph; only Dwinelle and Wheeler have modeled indoor routes.
- `public/floorprint/data/outdoor.js` finds walking routes among the listed campus buildings and joins them to indoor Dwinelle and Wheeler segments when a room is selected.
- `public/floorprint/walkthrough.js` drapes the aerial image over a 3DEP height mesh, projects it onto the roofs of extruded OSM buildings, and places the route, buildings, trees, and outdoor cameras at terrain elevation. Façade and tree appearance is procedural. `public/floorprint/app.js` binds movement, playback, stage transitions, and the current 2D diagram.
- `floorprint/scripts/extract_plan.py` is an experimental offline CV baseline for color-coded floor-plan images. It detects room polygons and guesses numeric labels; see [CV_BASELINE.md](CV_BASELINE.md) for reproduction and observed errors. It does not feed the route graph yet.

## Sources and limits

- Outdoor map data: [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0. The included extract is from the [OpenStreetMap API](https://api.openstreetmap.org/api/0.6/map?bbox=-122.2685,37.8665,-122.253,37.8770).
- Aerial basemap: [USGS NAIP Imagery](https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer), downloaded for the same geographic bounds and included as a 4000 × 3433 image at `public/floorprint/data/campus-aerial.jpg`.
- Ground elevation: [USGS 3DEP bare-earth DEM](https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer), sampled into `public/floorprint/data/campus-terrain.json` for the same bounds. The bundled grid is 256 × 220 samples with 0.1 m quantization.
- Room numbers and general circulation patterns: [2026 Berkeley Math Tournament guide, Dwinelle and Wheeler](https://live.berkeley.mt/assets/tournament-guide.pdf#page=5).
- Entrances and access context: [UC Berkeley ODAC Dwinelle](https://odac.berkeley.edu/wayfinding/campus-buildings/dwinelle-hall) and [Wheeler](https://odac.berkeley.edu/wayfinding/campus-buildings/wheeler-hall).
- 3D rendering: [Three.js](https://threejs.org/), MIT license included with the vendored modules.

The indoor shapes are independent sketches based on public diagrams. They are not official floor plans, measured geometry, or an accessibility guarantee. Outdoor building footprints and many heights come from OpenStreetMap; façades, windows, tree forms, and missing heights are stylized approximations rather than measured 3D scans. NAIP imagery is a fixed aerial snapshot, and 3DEP represents bare earth rather than structures. Outdoor building endpoints approximate the footprint, not a verified entrance; the route planner says so in those steps. Distances shown for indoor segments are schematic. The app is a research prototype, not a real-world navigation aid. The offline image extraction baseline is not connected to the 3D interior or navigation graph; automatic blueprint-to-3D conversion remains future work.
