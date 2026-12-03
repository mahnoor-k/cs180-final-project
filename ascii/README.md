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

### Wheeler Auditorium browser prototype

Choose Wheeler Hall from **Visit**, or press **M**, **7**, **Enter**. On the south terrace, press **E** or click **Enter Wheeler**. You arrive in the entry lobby. Choose a destination under **Route to** and use the usual movement keys to follow the dashed line. The route updates from your current position. **Esc**, **E**, or **Back to campus** returns you to your position on the terrace.

The room boundary in `browser/dist/data/wheeler-150.json` comes from the space outline enclosing the “150” and “AUDITORIUM” labels in `WheelerHall-01552-0F01.dwg`. Its coordinates were converted from inches to metres and oriented for the overhead view. The stage, seats and player arrival are illustrative. The demonstration connects Room 150 to an illustrative lobby, corridors, two seminar rooms and a reading room. These connections are game geometry.

## Play on Windows

On x64 Windows with .NET Framework 4.8, double-click `out/Play.cmd`. The included executable uses the adjacent assets and runs offline. To compile the native program from the supplied C# source instead, run `powershell -ExecutionPolicy Bypass -File out/tools/build_game.ps1`. Run the native gameplay checks with `out/CampusWalks.exe --check` from a terminal.

## Rebuild or develop

- `browser/dist/` contains the HTML, JavaScript, styles, and game-specific browser art. The packager reads `out/data/` and `out/src/Campus.cs`. It regenerates the browser tiles, terrain, collision data, glyph font and landmark manifest. These duplicate generated files are intentionally omitted from Git. Actor artwork, route data, sound and the survey map are supplied.
- `out/src/` contains the native renderer and game. `out/tools/` contains the reconstruction, baking, verification, and capture tools. `out/data/source/` contains survey snapshots, font and license. Python dependencies for reconstruction are pinned in `out/tools/requirements.txt`. Running either playable build does not require those scientific packages.
- To reconstruct the campus from source on Windows, run `powershell -ExecutionPolicy Bypass -File out/tools/rebuild.ps1`. It installs its build dependencies and writes a separate `rebuilt/` directory. See [the native README](out/README.md) for details and [the progress notes](out/PROGRESS.md) for source credits and visual studies. Historical QA galleries in those notes can be regenerated with the supplied tools.
- The three required `out/data/*.glyphs` archives are ordinary Git files. No Git LFS, API keys, cloud account, or Git submodule is needed.
