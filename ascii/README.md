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

The campus view also shows a relative outdoor foot traffic estimate and uses it to vary the pedestrians on mapped paths. Its hourly baseline comes from approximate two-way counts at one UC Berkeley campus entrance, published as Figure A-8 in [NCHRP Report 797](https://escholarship.org/content/qt11q5p33w/qt11q5p33w.pdf). That chart describes a typical weekday during the academic term; it is not a campus-wide count. Weekend and weather adjustments are explicit provisional factors because no Berkeley dataset pairing pedestrian counts with weather was available. The estimate is not a live count or a trained weather model.

Berkeley weather comes from [Open-Meteo](https://open-meteo.com/). The browser downloads a seven-day hourly forecast at startup, caches it for 24 hours, and interpolates the cached hourly values locally as time passes. This replaces 15-minute network polling while allowing the estimate to follow forecast conditions as they change.

## Play on Windows

On x64 Windows with .NET Framework 4.8, double-click `out/Play.cmd`. The included executable uses the adjacent assets and runs offline. To compile the native program from the supplied C# source instead, run `powershell -ExecutionPolicy Bypass -File out/tools/build_game.ps1`. Run the native gameplay checks with `out/CampusWalks.exe --check` from a terminal.

## Rebuild or develop

- `browser/dist/` contains the HTML, JavaScript, styles, and game-specific browser art. The packager reads `out/data/` and `out/src/Campus.cs`. It regenerates the browser tiles, terrain, collision data, glyph font and landmark manifest. These duplicate generated files are intentionally omitted from Git. Actor artwork, route data, sound and the survey map are supplied.
- `out/src/` contains the native renderer and game. `out/tools/` contains the reconstruction, baking, verification, and capture tools. `out/data/source/` contains survey snapshots, font and license. Python dependencies for reconstruction are pinned in `out/tools/requirements.txt`. Running either playable build does not require those scientific packages.
- To reconstruct the campus from source on Windows, run `powershell -ExecutionPolicy Bypass -File out/tools/rebuild.ps1`. It installs its build dependencies and writes a separate `rebuilt/` directory. See [the native README](out/README.md) for details and [the progress notes](out/PROGRESS.md) for source credits and visual studies. Historical QA galleries in those notes can be regenerated with the supplied tools.
- The three required `out/data/*.glyphs` archives are ordinary Git files. No Git LFS, API keys, cloud account, or Git submodule is needed.
