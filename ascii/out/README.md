# Berkeley Campus Walks

Walk from Upper Sproul through Sather Gate, past the Campanile and across Memorial Glade to the Gateway on Hearst. The game covers 0.88 km² of Campus Park and its perimeter sidewalks. Afternoon sunlight, stonework, leaves, people and moving water are drawn in colored characters.

![Sather Gate from Sproul](screenshots/03-sather-gate.png)

## Play on Windows

**Double-click Play.cmd or CampusWalks.exe.** Keep the executable beside its data folder. The game runs offline on x64 Windows with desktop .NET Framework 4.8 and uses the CPU for rendering.

A new walk starts near Doe Library. Returning players resume their saved walk. To see the Sproul approach immediately, press **M**, select **Sather Gate** and press **Enter**. Walk through the central arch or either side opening.

- **Space** pauses and resumes the entire scene.
- **WASD / arrows** move relative to the screen. Walk at 4.9 m/s or hold **Shift** to run at 10.5 m/s.
- **+ / − or the mouse wheel** changes zoom. **R** cycles through three camera headings. Map arrivals frame each landmark from a suitable direction. The widest zoom near the Campanile frames its spire.
- **M** opens the map. Drag the map to pan. Click a marker or name, then **Start walk here** or **Pin to compass**. **J** opens the field journal. In either view, **1–9** or **↑ / ↓** selects a place, **Enter** starts there, **P** sets a pin and **Esc** returns.
- **T** reveals the paths beneath the canopy. In the regular view, foreground crowns and branches fade around the walker and nearby landmarks.
- **C** plays the carillon near Sather Tower. **V** toggles sound. **H** hides the interface, **F11** toggles full screen and **? / F1** opens help.

Position, zoom, camera heading, pin and discoveries save to `save/walk.json`. The original journal entries keep their numbers. Wheeler Hall, the Gateway and Sproul Plaza are entries seven through nine.

## Campus reconstruction

The builder combines OpenStreetMap footprints, courtyards and circulation with 1,611,115 USGS lidar samples and a one-meter elevation grid. The campus cut contains 138 footprints. Of those, 121 use lidar heights, three use mapped heights and nine use floor counts or estimates. Two small kiosks have single-story models. Doe Library, the Gateway and the Undergraduate Academic Building use modeled heights. The two recent buildings postdate the lidar. For 26 buildings, clusters of rooftop returns distinguish taller wings from the lower roof, including the towers at Bauer Wurster, Simon and Stanley.

Mapped surfaces and photographed landmark approaches take precedence over a color-based interpretation of federal aerial imagery. Paving under foliage and changes since the imagery was flown are approximate. The Gateway follows the mapped pedestrian axis from Hearst at Arch, with separate lower wings around the underpass. Bay spacing, headroom, facade trim and the crowns of pollarded trees are visual reconstructions.

Three depth-tested character atlases provide the camera headings. Each tile stores the ground below roofs and the scenery behind trees. The game caches nearby tiles, then animates grass and foliage, dappled light, squirrels, people, traffic, the fountain and creek water as the scene is drawn.

## Rebuild from the supplied data

The source snapshots, Python world builder and C# game source are included. A rebuild needs x64 Python 3.12, the Windows .NET Framework C# compiler and about 3 GB of working disk space. The wrapper installs missing packages inside the project. A first dependency install needs internet access. World generation can run offline from the shipped snapshots.

From this folder in PowerShell, run the command below. It builds a separate playable copy in the sibling `rebuilt` folder, renders the screenshots and motion clips and runs the walking and world checks.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\rebuild.ps1
```

Use `-PythonExe` to select an interpreter or `-Destination` to choose an output directory inside your project. Close any game using that destination before rebuilding it.

- **tools/fetch_lidar.py** traverses the public EPT hierarchy through level 8, downloads intersecting LAZ nodes and clips them to the campus. Run it to reacquire the point sample. The 79 upstream URLs and SHA-256 hashes are recorded in `data/source/lidar-manifest.json`.
- **tools/build_world.py** reads the archived OSM XML and Terrarium PNGs. It downloads missing snapshots, assembles polygons and exports geometry, materials, terrain and collision. **tools/lidar.py** estimates roofs and reconstructs crowns.
- **tools/bake.py** builds facade, roof, landmark, bridge and vegetation geometry and depth-tests it into `data/campus.glyphs`, `data/north.glyphs` and `data/east.glyphs`. Every visible cell contains one printable ASCII code. The scratch buffer lives in the project’s `.bake` folder.
- **tools/font.py**, **survey_map.py** and **bells.py** generate the glyph atlas, survey map and bell sound.
- **src/** contains the desktop game. **tools/build_game.ps1** recompiles it using the Windows Framework compiler.

## Screenshots and verification

The desktop renderer produces full-size stills and sixteen frames of motion at each of twenty viewpoints. Two further clips follow the player on the [Wheeler steps](screenshots/motion/wheeler-steps.webp) and [Memorial Glade](screenshots/motion/lawn-walk.webp). [Facade comparison sheet](screenshots/facades.jpg) The route check drives keyboard input through the same collision and camera code used in play. [Sather Gate in motion](screenshots/motion/sather-gate.webp) · [Landmark and facade clips](screenshots/motion/) · [Sproul-to-Hearst route frames](screenshots/route-1.jpg) · [West campus route frames](screenshots/route-2.jpg) · [Creek-crossing route frames](screenshots/route-3.jpg) · [Keyboard walks](screenshots/walks.txt) · [Frame timings](screenshots/checks.txt) · [World checks](screenshots/world-checks.txt)

To reproduce the render and gameplay checks without changing your saved walk, run these commands from this folder.

```powershell
Start-Process .\CampusWalks.exe -ArgumentList '--screenshots' -Wait
Start-Process .\CampusWalks.exe -ArgumentList '--check' -Wait
```

## Data and attribution

**© OpenStreetMap contributors.** The OSM extract and derived campus geography database are available under the Open Data Commons Open Database License 1.0. The source extract spans −122.2667° to −122.2520° longitude and 37.8674° to 37.8762° latitude. [OpenStreetMap attribution](https://www.openstreetmap.org/copyright) · [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) · [Campus on OpenStreetMap](https://www.openstreetmap.org/#map=17/37.8721/-122.2595)

**3DEP data courtesy of the U.S. Geological Survey.** The points come from the 2019–2021 Alameda County acquisition, EPT collections CA_AlamedaCo_2_2021 and CA_AlamedaCo_3_2021. The archived crop stores local east, north and elevation in centimeters, ASPRS classification and return number. [NOAA acquisition metadata](https://www.fisheries.noaa.gov/inport/item/71712) · [USGS lidar registry](https://registry.opendata.aws/usgs-lidar/) · [Unit 2 EPT metadata](https://s3-us-west-2.amazonaws.com/usgs-lidar-public/CA_AlamedaCo_2_2021/ept.json) · [Unit 3 EPT metadata](https://s3-us-west-2.amazonaws.com/usgs-lidar-public/CA_AlamedaCo_3_2021/ept.json)

**Federal aerial imagery.** The bundled `data/source/naip-campus.jpg` is a 1,938 × 1,482 RGB export from the USGS National Map NAIP Plus service. It covers the reconstruction’s geographic bounds in WGS84 with aspect adjustment disabled. Esri World Imagery provided an independent visual check of roofs and plazas. [USGS NAIP Plus](https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer) · [Esri World Imagery](https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer)

**Mapzen / Tilezen terrain tiles.** Four Terrarium tiles provide the regional elevation base and fill sparse ground coverage. United States 3DEP and global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey. [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/) · [Dataset credits](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)

The glyphs use IBM Plex Mono Medium under the SIL Open Font License 1.1. The font and its license accompany the snapshots. The desktop interface uses fonts installed with Windows. [IBM Plex](https://github.com/IBM/plex) · [Bundled font license](data/source/OFL.txt)

Campus history, architecture and layout checks used UC Berkeley’s visitor and campus resources. The bell phrase was synthesized for this game. [Official campus map](https://www.berkeley.edu/map/) · [Visitor tour](https://visit.berkeley.edu/campus-visits/general-tour) · [Campanile history](https://visit.berkeley.edu/campus-attractions/campanile-sather-tower/history-campanile/about) · [South Hall](https://www.ischool.berkeley.edu/about/southhall) · [Doe’s north facade](https://internationaloffice.berkeley.edu/sites/default/files/styles/openberkeley_image_full/public/general/dsc_7609_1.jpg?itok=_9pz7GKY)

Berkeley’s photos of Wheeler, South Hall, Sather Gate, Upper Sproul, the Campanile and Memorial Glade guided the materials and entrances. The Gateway study includes photographs from the August 2026 opening. [Berkeley visitor photo tour](https://visit.berkeley.edu/campus-visits/general-tour) · [Outdoor venue photographs](https://eventservices.berkeley.edu/venues/outdoor-venues/) · [Esplanade materials and planting](https://eventservices.berkeley.edu/venues/outdoor-venues/campanile-esplanade/) · [Gateway opening photographs](https://cdss.berkeley.edu/news/welcoming-events-held-uc-berkeley-students-and-community-gateway) · [Gateway site and aerial views](https://capitalstrategies.berkeley.edu/gateway) · [Strawberry Creek photographs](https://www.weekendsherpa.com/stories/explore-uc-berkeley-s-secret-spots/)
