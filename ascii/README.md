# Berkeley Campus Walks

Explore the UC Berkeley campus as a colored ASCII world. This folder contains the Windows game, a static browser port, the runtime data for both, and the source and survey inputs used to rebuild them.

## Walk to a room in the browser game

Search by building, room number, or floor in the campus header. Follow the gold dots to the marked entrance and press E. Indoors, the map shows your current route, the destination door, and numbered stairs and elevators. Walk with the existing controls or select **Follow route**. The floor selector previews the drawing. **Return to walker** restores your physical floor. Selecting a room in another building routes you back to the exit before the outdoor leg.

| Building | Sheets with indexed rooms | Campus entry |
| --- | --- | --- |
| Wheeler Hall | B01, B02, F01 through F04 | South entrance, F01 |
| Dwinelle Hall | Levels A, B, C, D, E, G, FF1 and FF2 | Level D |
| Social Sciences Building | B01 and F01 through F09 | F01 |

The index includes rooms whose outlines are known but whose doors or connecting corridors could not be matched. The planner explains those gaps. More details and rebuild commands are in [the browser navigation notes](browser/NAVIGATION.md).

## Play in a desktop browser

From the repository root, run the launcher with Python 3.12. On Windows, use `py -3.12` in place of `python3`.

```sh
cd ascii
python3 browser/serve.py
```

The launcher packages missing browser assets automatically, opens the game, and starts the satellite model refresh alongside it. If the CV packages are not installed, it creates an ignored `.weather-cv-venv` in this folder and installs them on first launch. The game opens while this one-time setup runs; the satellite estimate appears after setup and the first data fetch complete. Close the launcher or press Ctrl+C to stop the server and refresh worker. Static hosting still works for the map, but only this launcher runs the live satellite refresh.

Use WASD or arrows to walk, Shift to run, +/− to zoom, R to rotate, M for the draggable map, and J for field notes. Press ? for all controls.

### Wheeler classroom finder

Choose Wheeler Hall and press **E** on the terrace, or open `classrooms.html` on the browser server. Use **WASD** or the arrow keys in the 3D cutaway. The expandable corner map shares your position and route. Select a numbered room and walk along the marked path, or choose **Follow route**. Select **Stairs** or **Elevator** for a floor change, then press **E** at the indicated landing. You can also choose another floor landing as your destination.

The room footprints, circulation polygons and labeled floor connectors come from the supplied Wheeler CAD sheets. Wall heights, furniture placement, chalkboard trim and marks, stair treads and elevator animations are visual approximations. The classroom references include Berkeley photographs of [Wheeler 106](https://rtl.berkeley.edu/classroom-database/wheeler-0106), [212](https://rtl.berkeley.edu/classroom-database/wheeler-0212), [20](https://rtl.berkeley.edu/classroom-database/wheeler-0020) and [300](https://rtl.berkeley.edu/wheeler-300). The bottom basement sheet has no mapped teaching corridor. Routes require connected geometry. Room 20's doorway remains unresolved. Elevator labels do not establish present service or step-free access.

The browser floor plan index is available from the campus view’s **Floor plans** link. It includes the interactive Wheeler walkthrough and current UC Berkeley Library plans for Doe Library, Main (Gardner) Stacks, and Moffitt Library. The three library PDFs stay on Berkeley’s servers and need an internet connection.

Use **Scan torso** on the campus page to map a pixelated shirt crop onto the walker. It needs camera permission and HTTPS or localhost. Only the small processed crop is saved in this browser; **Clear custom shirt** restores the default sprite. See [the camera avatar plan](CAMERA_AVATAR_PLAN.md) for scope and limitations.

### Weather and crowds

Open **Weather & crowds** in the campus view. **Live data** follows Berkeley's weather from [Open-Meteo](https://open-meteo.com/); the browser fetches hourly temperature, rain, snow, weather code, cloud cover, visibility and wind for the available recent days and forecast, then caches it for an hour. The satellite card shows the NOAA GOES-18 image estimate and, when two usable scans are available, a regional cloud-motion direction and speed. Choose a date and Berkeley-local time to preview that point in the weather data. **Clear**, **Fog**, **Rain** and **Storm** are manual sky previews. **Current conditions** returns to today's live weather and time. The scene renders rain, fog, snow, lightning, cloud tint, wind-bent grass, and day/night lighting. The detailed sliders adjust rain, fog, wind speed and direction.

See the [satellite computer-vision weather plan](WEATHER_CV_PLAN.md) for a proposal to add GOES-West imagery and a lightweight CNN estimate of Berkeley cloud conditions to this panel.

Lamp posts come from the street lamps mapped in [OpenStreetMap](https://www.openstreetmap.org/copyright) (`highway=street_lamp`, © OpenStreetMap contributors, ODbL). `python3 browser/fetch_street_lamps.py` refreshes `browser/dist/data/street-lamps.json`. OSM covers only parts of campus, mainly around Doe, Wheeler and the northeast corner. On paths more than 60 m from a mapped lamp, the game adds evenly spaced posts. Those posts stay at least 16 m from campus gates and 1.5 m from walls.

Crowds are estimated from historical patterns and schedules, not live camera counts. `browser/dist/crowd.js` builds a 2 m walking grid and routes walkers with A* between campus gates, teaching buildings and hubs. Arrivals cluster before class start times and departures after class end times using the loaded Berkeley course schedule. `browser/dist/campus-calendar.js` scales classes for instruction days, RRR week, finals, holidays and breaks. The background hourly shape comes from Figure A-8 of [NCHRP Report 797](https://escholarship.org/content/qt11q5p33w/qt11q5p33w.pdf), a general pedestrian-traffic pattern rather than a Berkeley-specific count. Each figure stands for about 10 people.

The crowd model adds seeded randomness to route and spawn choices. Campus activity is highest on weekdays during class hours, fades in the evening and overnight, and drops to a small background level on weekends. On Tuesday and Thursday evenings, walkers head from campus gates and hubs toward Frat Row on Piedmont and the Telegraph/Durant bar area, including Kip’s; later flows head back toward campus exits and hubs. These are simulated routines, not measured attendance or a real-time event feed.

The **Professor Pokédex** has twelve collectible faculty cards. Each professor has their own pixel avatar, styled after public photos (hair, glasses, usual outfit), drawn in `browser/dist/faculty-sprites.js`. Find a numbered avatar, move close, and press **E** to talk: a Pokémon-style dialogue box shows their portrait and a few first-person lines, each paraphrasing a public fact with a **source** link. Talking unlocks the card, which holds a short research summary, the same lines, and a link to the official Berkeley profile. The collection saves in the browser. Alexei (Alyosha) Efros and Ren Ng, who teach CS 180 in Fall 2026, pace the plaza south of The Gateway, where the course meets. The other avatars' routes are fictional and do not represent professors' real-time locations.

Class times and rooms come from `browser/dist/data/class-flows.json`. Generate it with `python3 browser/fetch_class_flows.py`, which scrapes the Fall 2026 schedule on classes.berkeley.edu. Pages are cached in `.class-cache/`. Detail pages are slow, so `--cache-only` skips any page that is not already cached. Sections without an enrollment count use typical sizes, such as 60 for a lecture and 22 for a discussion. The committed file was built from about 200 detail pages, so most sizes are typical values rather than real enrollment. Without the file, the game falls back to the hourly curve alone.

## Play on Windows

On x64 Windows with .NET Framework 4.8, double-click `out/Play.cmd`. The included executable uses the adjacent assets and runs offline. To compile the native program from the supplied C# source instead, run `powershell -ExecutionPolicy Bypass -File out/tools/build_game.ps1`. Run the native gameplay checks with `out/CampusWalks.exe --check` from a terminal.

## Rebuild or develop

- `browser/dist/` contains the HTML, JavaScript, styles, and game-specific browser art. The packager reads `out/data/` and `out/src/Campus.cs`. It regenerates the browser tiles, terrain, collision data, glyph font and landmark manifest. These duplicate generated files are intentionally omitted from Git. Actor artwork, route data, sound and the survey map are supplied.
- `out/src/` contains the native renderer and game. `out/tools/` contains the reconstruction, baking, verification, and capture tools. `out/data/source/` contains survey snapshots, font and license. Python dependencies for reconstruction are pinned in `out/tools/requirements.txt`. Running either playable build does not require those scientific packages.
- To reconstruct the campus from source on Windows, run `powershell -ExecutionPolicy Bypass -File out/tools/rebuild.ps1`. It installs its build dependencies and writes a separate `rebuilt/` directory. See [the native README](out/README.md) for details and [the progress notes](out/PROGRESS.md) for source credits and visual studies. Historical QA galleries in those notes can be regenerated with the supplied tools.
- The three required `out/data/*.glyphs` archives are ordinary Git files. No Git LFS, API keys, cloud account, or Git submodule is needed.
