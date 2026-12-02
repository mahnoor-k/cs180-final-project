# Floorprint handoff for the next coding model

Updated: December 2, 2026. This is a handoff of the current prototype, not a claim that the project is finished.

## Start here

- Repository: https://github.com/mahnoor-k/cs180-final-project
- Working branch: `feat/berkeley-roomwalk`
- Use the `feat/berkeley-roomwalk` checkout. It is separate from the user's original local checkout; do not reset either checkout.
- Base commit before the work described here: `b32d5c2` (`Add Floorprint room-to-room Berkeley atlas`). The user authorized committing and pushing this work to `origin/feat/berkeley-roomwalk` on December 2, 2026.
- Start with `floorprint/README.md` and inspect the current Git status before editing.

## User's goal and preferences

Build an immersive UC Berkeley campus navigation prototype for a CS180 final project. The outdoor map should cover the main campus and nearby paths, look and move more like [Berkeley Simulator](https://berkeley-simulator.pages.dev/), and help a person recognize landmarks while following a route. A user should select a start and destination, see a route across campus, and transition inside buildings with stair/elevator guidance. Dwinelle and Wheeler are the only buildings with indoor walkthroughs at present. The user wants a distinctive presentation, but specifically asked for the simulator's sense of a 3D, walkable place rather than a conventional website layout.

The user is interested in floor-plan computer vision and eventually wants coverage of **all campus buildings**. [Berkeley's Campus Drawings Archive](https://facilities.berkeley.edu/operating-units/fs-information-technology/gis-mapping-and-drawing/campus-drawings-archive) requires access. It is not a data source currently available to this code; do not publish restricted drawings without permission.

## What is implemented locally

1. `floorprint/scripts/build_campus.py` parses a bounded OpenStreetMap extract (`floorprint/data/osm-map.xml`) into `public/floorprint/data/campus.json`. It builds outdoor building geometry, named landmarks, destinations, walk nodes and edges, and approximate endpoints for buildings. It handles multipolygon holes, including Dwinelle's courtyard, and reads explicit OSM building heights when available. The latest rebuild reported **678 buildings, 123 destinations, 7,374 walk nodes, and 8,472 walk edges**. The OSM extract covers approximately longitude -122.2685 to -122.2530 and latitude 37.8665 to 37.8770.
2. `public/floorprint/data/indoor.js` (already present at the base commit) contains **manually sketched, schematic** Dwinelle and Wheeler floors and a room/corridor/connector graph. `public/floorprint/data/outdoor.js` joins outdoor routes to indoor route stages when one endpoint is a supported room. The UI lets a user choose stairs or elevator, including routes between different buildings.
3. `public/floorprint/walkthrough.js` uses locally vendored [Three.js](https://threejs.org/) to render the isometric campus, an elevated route-following camera, an optional eye-level camera, route lines and markers, and schematic room interiors. Its outdoor ground drapes the locally bundled `public/floorprint/data/campus-aerial.jpg` snapshot from [USGS NAIP imagery](https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer) over the `campus-terrain.json` height grid from [USGS 3DEP](https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer). The aerial image is also projected onto the roofs of extruded OSM footprints. Terrain height is sampled for building bases, trees, markers, routes, and cameras. Façade textures and varied tree forms are procedural. Featured Dwinelle/Wheeler roofs are hidden in close follow view so the route remains visible. There is no streaming tile service or API key.
4. `public/floorprint/app.js` and `index.html` provide the destination controls, route sequence, playback slider, auto walk, moving mini-map dot, projected landmark labels, heading/distance HUD, and map/follow/eye-level switching. CSS is layered through `style.css`, `atlas.css`, `immersive.css`, and `simulator.css`.
5. Outdoor routes support the mapped destinations; only Dwinelle and Wheeler have indoor scenes. When a building has no verified entrance, route text describes its endpoint as approximate. The UI credits its sources in the footer.
6. `floorprint/scripts/extract_plan.py` is an **offline experimental CV baseline** added after the initial handoff. It segments the color-coded room regions of a floor-plan image and guesses room numbers with local font-template matching. See `floorprint/CV_BASELINE.md` for commands, examples, and observed errors. Its output is not connected to indoor routing or the site.

## How to run and check

From the worktree root:

```powershell
npm start
```

Open `http://127.0.0.1:8002/floorprint/`. `npm start` serves the static page through the repository's `server/server.mjs`; its default port is 8002. Floorprint itself does not require an API key. A prior session used port 8766 for a temporary preview, but **do not assume that preview server is still running**.

Rebuild generated outdoor data after changing the OSM extract or build script:

```powershell
python floorprint/scripts/build_campus.py
```

Refresh the bundled terrain grid from USGS when needed (requires Pillow and NumPy):

```powershell
python floorprint/scripts/build_terrain.py
```

Refresh the bundled 4000 × 3433 NAIP image from USGS when needed:

```powershell
python floorprint/scripts/build_aerial.py
```

Checks run on December 1–2, 2026:

- `node --test floorprint/tests/routes.test.mjs`: **6/6 passed**. The tests cover room-to-room routes, stairs/elevator selection, reverse outdoor path, same-building routing, every listed building's outdoor connection, and joining an exterior route into Wheeler.
- `node --check public/floorprint/app.js` and `node --check public/floorprint/walkthrough.js`: passed.
- Browser QA showed the campus overview, outdoor follow view, and eye-level views at the start and midpoint after the terrain and façade update. The ground and route followed the hillside and roofs sampled the aerial image. There were no browser console warnings/errors. This was visual QA of the local build, not a usability study.
- `npm test` (the repository-wide **AirPen** suite) was also attempted during this handoff: 27 passed and 5 existing localhost server tests failed with `connect EACCES 127.0.0.1:<ephemeral-port>` in this managed environment. Those failures were outside the Floorprint tests and are not evidence that the Floorprint route graph failed. The local port-8766 preview was subsequently available and used for browser QA.

## Data, provenance, and limitations

- Outdoor geometry and walking paths: [OpenStreetMap extract](https://api.openstreetmap.org/api/0.6/map?bbox=-122.2685,37.8665,-122.253,37.8770); [OSM copyright/ODbL attribution](https://www.openstreetmap.org/copyright).
- Fixed 4000 × 3433 aerial image: [USGS NAIP ImageServer](https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer).
- Bare-earth terrain: [USGS 3DEP ImageServer](https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer), sampled to a 256 × 220 grid with 0.1 m height quantization by `floorprint/scripts/build_terrain.py`.
- Room numbers and broad indoor circulation cues: [2026 Berkeley Math Tournament guide](https://live.berkeley.mt/assets/tournament-guide.pdf#page=5), plus [Dwinelle](https://odac.berkeley.edu/wayfinding/campus-buildings/dwinelle-hall) and [Wheeler](https://odac.berkeley.edu/wayfinding/campus-buildings/wheeler-hall) access descriptions from UC Berkeley ODAC.
- The 3D exterior buildings are simplified OSM extrusions with projected aerial roofs and stylized façade textures, not accurate façades or photogrammetry. The 3DEP ground is a bare-earth DEM, and building bases are placed at the minimum sampled height of their footprint. This can bury uphill walls and does not reproduce steps, retaining walls, tree species, or building-specific architectural details. Floorprint has **not** imported the simulator reference's code or assets.
- Indoor rooms and corridors are sketches, not measured or official floor plans. Indoor distances, room connectivity, stair/elevator placement, and outdoor endpoints require validation before anyone uses them to navigate. The moving marker follows simulated route progress; there is no live GPS or indoor positioning. Do not present the prototype as an accessible or reliable real-world navigation aid.
- **The current indoor layouts are hand authored.** There is now a small, offline OpenCV room-region detector with template-based numeric label guesses, but no trained model, door/corridor graph extraction, correction interface, or automatic blueprint-to-3D conversion. It detected 6/6 Wheeler floor 2 rooms with correct number guesses and 16/16 Dwinelle floor E rooms with 11/16 correct guesses on two color-coded tournament diagrams; these are inspected examples, not held-out accuracy. The project's planned CS180 CV contribution is to parse a floor-plan image into walls, doors, room labels, and a corrected graph, then generate the 3D interior from that graph. [CubiCasa5K](https://github.com/CubiCasa/CubiCasa5k) offers annotated floor plans and baseline code, but its plans differ from Berkeley institutional plans and its [license is CC BY-NC 4.0](https://github.com/CubiCasa/CubiCasa5k/blob/master/LICENSE). Test transfer before relying on it.
- The terrain and roof upgrade improves spatial realism but is not itself a floor-plan CV contribution.

## Suggested continuation

1. Preserve the established project scope and inspect Git status before editing. Run the Floorprint-specific tests and local preview after changes.
2. For outdoor realism, replace procedural façades with building-specific, permitted scans or photographs where available; validate their geometry and optimize renderer load before expanding. Keep the route clear in follow and eye-level views.
3. Build an honest CV pipeline with one permitted floor-plan image, a visible predicted-vs-source overlay, manual correction, and quantitative results. Do not imply the current hand-authored floors were automatically reconstructed.
4. Expand indoor coverage only as plans and usage permission become available. The archive access request is pending, not a data source the code can use today.

## Git state to preserve

The implemented files include `.gitignore`; `floorprint/README.md`, `floorprint/CV_BASELINE.md`, and this handoff; the OSM extract and build scripts under `floorprint/`; route tests; and the site under `public/floorprint/`, including the generated campus JSON, aerial JPG, and terrain JSON. The source PDF, rendered page images, review JSON, and overlays are intentionally ignored under `floorprint/tmp/` and `floorprint/output/`. Inspect `git status --short --branch` before doing anything that might discard local work.
