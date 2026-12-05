# Berkeley Campus Walks

Explore the UC Berkeley campus as a colored ASCII world. This folder contains the Windows game, a static browser port, the runtime data for both, and the source and survey inputs used to rebuild them.

## Play in a desktop browser

From the repository root, run these commands with Python 3.12 (standard library only). On Windows, use `py -3.12` in place of `python3`.

```sh
cd ascii
python3 browser/package_assets.py
python3 browser/serve.py
```

The first command that runs Python converts the three bundled glyph archives into independently streamable web tiles. Run it once after cloning and again after updating the campus data. The server opens the game in your browser. Close the server or press Ctrl+C to stop it. To use a fixed address and resume the same browser save across launches, run `python3 -m http.server 8000 --bind 127.0.0.1 --directory browser/dist` and visit **http://127.0.0.1:8000**. After packaging, any static HTTP host can serve the entire `browser/dist/` folder.

Use WASD or arrows to walk, Shift to run, +/− to zoom, R to rotate, M for the draggable map, and J for field notes. Press ? for all controls.

### Wheeler classroom finder

Choose Wheeler Hall and press **E** on the terrace, or open `classrooms.html` on the browser server. Use **WASD** or the arrow keys in the 3D cutaway. The expandable corner map shares your position and route. Select a numbered room and walk along the marked path, or choose **Follow route**. Select **Stairs** or **Elevator** for a floor change, then press **E** at the indicated landing. You can also choose another floor landing as your destination.

The room footprints, circulation polygons and labeled floor connectors come from the supplied Wheeler CAD sheets. Wall heights, furniture placement, stair treads and elevator animations are visual approximations. The classroom references include Berkeley photographs of [Wheeler 106](https://rtl.berkeley.edu/classroom-database/wheeler-0106), [212](https://rtl.berkeley.edu/classroom-database/wheeler-0212), [20](https://rtl.berkeley.edu/classroom-database/wheeler-0020) and [300](https://rtl.berkeley.edu/wheeler-300). The bottom basement sheet has no mapped teaching corridor. Routes require connected geometry. Room 20's doorway remains unresolved. Elevator labels do not establish present service or step-free access.

The browser floor plan index is available from the campus view’s **Floor plans** link. It includes the interactive Wheeler walkthrough and current UC Berkeley Library plans for Doe Library, Main (Gardner) Stacks, and Moffitt Library. The three library PDFs stay on Berkeley’s servers and need an internet connection.

Use **Scan torso** on the campus page to map a pixelated shirt crop onto the walker. It needs camera permission and HTTPS or localhost. Only the small processed crop is saved in this browser; **Clear custom shirt** restores the default sprite. See [the camera avatar plan](CAMERA_AVATAR_PLAN.md) for scope and limitations.

### Weather and crowds

Open **Weather & crowds** in the campus view. In **Live** mode the sky follows Berkeley's actual weather from [Open-Meteo](https://open-meteo.com/). The browser fetches hourly temperature, rain, snow, weather code, cloud cover, visibility and wind for the past seven days plus the forecast. It caches the data for an hour. The scene renders rain, fog, snow, lightning, cloud tint, and wind that bends the grass. It also renders the real day and night cycle with lamp glows. **Clear**, **Fog**, **Rain** and **Storm** override the live sky. The sliders adjust rain, fog, wind speed and wind direction. **Pick a time** jumps to any time this week. Past days use the recorded weather and later days use the forecast.

Lamp posts come from the street lamps mapped in [OpenStreetMap](https://www.openstreetmap.org/copyright) (`highway=street_lamp`, © OpenStreetMap contributors, ODbL). `python3 browser/fetch_street_lamps.py` refreshes `browser/dist/data/street-lamps.json`. OSM covers only parts of campus, mainly around Doe, Wheeler and the northeast corner. On paths more than 60 m from a mapped lamp, the game adds evenly spaced posts. Those posts stay at least 16 m from campus gates and 1.5 m from walls.

Crowds are modeled, not measured, because no public live pedestrian feed exists for campus. `browser/dist/crowd.js` builds a 2 m walking grid and routes walkers with A* between campus gates, teaching buildings and hubs. Arrivals cluster before class start times and departures after class end times. Some students walk between buildings, and the share heading off campus grows through the afternoon and on Fridays. Background traffic follows the hourly curve from Figure A-8 of [NCHRP Report 797](https://escholarship.org/content/qt11q5p33w/qt11q5p33w.pdf). `browser/dist/campus-calendar.js` scales classes for instruction days, RRR week, finals, holidays and breaks. Each figure stands for about 10 people.

The **Campus moments** selector adds clearly marked Frat Row and Memorial Stadium preview scenarios. These currently scale the modeled campus crowd globally; their event anchors are ready for a dated Berkeley Athletics/calendar feed and localized destination routing. Class changes already use the loaded schedule and show the next departure wave.

Open **Weather & crowds → Start local count** to use the device camera and the MediaPipe EfficientDet Lite0 person detector. It runs inference in the browser; no video frames are uploaded. The JavaScript runtime and model are downloaded on first use, so the browser needs internet access for initial setup. MediaPipe may send basic usage metrics. Camera access requires HTTPS or localhost. Select the campus zone in view and enter the approximate visible ground area. The live preview marks person detections and publishes a smoothed count for that zone; stop the camera or close the panel to return to schedule-based crowds. This counts people visible in that camera view, not unique passers-by or the whole plaza. A fixed elevated feed aimed at the selected zone is needed for representative crowd estimates; the camera view is not geolocated automatically. Four valid zone IDs are `sproul`, `telegraph`, `west-crescent`, and `north-gate`. Estimates older than 30 seconds are discarded. The integration contract in `browser/dist/crowd-vision.js` also accepts aggregate counts or provider estimates via `publishCrowdEstimate`.

The **Professor Pokédex** button and nearby walking NPC demonstrate the faculty interaction flow. `browser/dist/faculty.js` intentionally contains a fictional placeholder profile and a response-provider hook. Replace it with verified public faculty profiles and a grounded, source-linked conversation adapter before presenting real names, biographies, or schedules.

Class times and rooms come from `browser/dist/data/class-flows.json`. Generate it with `python3 browser/fetch_class_flows.py`, which scrapes the Fall 2026 schedule on classes.berkeley.edu. Pages are cached in `.class-cache/`. Detail pages are slow, so `--cache-only` skips any page that is not already cached. Sections without an enrollment count use typical sizes, such as 60 for a lecture and 22 for a discussion. The committed file was built from about 200 detail pages, so most sizes are typical values rather than real enrollment. Without the file, the game falls back to the hourly curve alone.

## Play on Windows

On x64 Windows with .NET Framework 4.8, double-click `out/Play.cmd`. The included executable uses the adjacent assets and runs offline. To compile the native program from the supplied C# source instead, run `powershell -ExecutionPolicy Bypass -File out/tools/build_game.ps1`. Run the native gameplay checks with `out/CampusWalks.exe --check` from a terminal.

## Rebuild or develop

- `browser/dist/` contains the HTML, JavaScript, styles, and game-specific browser art. The packager reads `out/data/` and `out/src/Campus.cs`. It regenerates the browser tiles, terrain, collision data, glyph font and landmark manifest. These duplicate generated files are intentionally omitted from Git. Actor artwork, route data, sound and the survey map are supplied.
- `out/src/` contains the native renderer and game. `out/tools/` contains the reconstruction, baking, verification, and capture tools. `out/data/source/` contains survey snapshots, font and license. Python dependencies for reconstruction are pinned in `out/tools/requirements.txt`. Running either playable build does not require those scientific packages.
- To reconstruct the campus from source on Windows, run `powershell -ExecutionPolicy Bypass -File out/tools/rebuild.ps1`. It installs its build dependencies and writes a separate `rebuilt/` directory. See [the native README](out/README.md) for details and [the progress notes](out/PROGRESS.md) for source credits and visual studies. Historical QA galleries in those notes can be regenerated with the supplied tools.
- The three required `out/data/*.glyphs` archives are ordinary Git files. No Git LFS, API keys, cloud account, or Git submodule is needed.
