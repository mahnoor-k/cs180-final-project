# Browser navigation data

The supplied archive contains 54 DWG sheets across six buildings. Each generated floor record retains its source filename. Roof and partial-floor drawings may contain no navigable corridor. The building directory uses a building ID, drawing level and room number together.

| Building | Sheets | Campus connection |
| --- | ---: | --- |
| Cory Hall | 9 | Room outlines extracted. No matched exterior-to-corridor threshold in this import. |
| Dwinelle Hall | 10 | Level D entrance. Exterior placement estimated from the campus footprint. |
| Social Sciences Building | 11 | Floor 1 entrance near the campus entrance node. |
| Soda Hall | 8 | Interior extraction only. No corresponding named footprint in the baked outdoor building set. |
| Valley Life Sciences Building | 9 | Interior extraction only. Two plausible orientations against the outdoor footprint leave the exterior registration unresolved. |
| Wheeler Hall | 7 | Floor 1 south entrance, using the campus entrance location and a matched CAD lobby swing. |

Campus entry coordinates are game locations. Room thresholds require a door swing with opposite samples in the room and a labeled circulation polygon. Hall-to-hall passages use the same rule. Stair thresholds use a labeled stair polygon. Elevator thresholds use door-layer segments crossing between labeled shaft and hallway space. Floor travel requires a common shaft or stair identifier, usable mapped landings at both ends and a route from the arrival landing. Openings, unlabeled rooms, furnishings and current public access have not been field verified. The renderer uses the boundaries of mapped spaces for its interior walls. Room furniture is illustrative.

Entrance-connected rooms in the current import are Wheeler F01 (11), F02 (12), F04 (15), Dwinelle F0C (35), F0D (27), F0E (2), FF2 (21), and Social Sciences B01 (6) and F01 (15). Other indexed rooms remain available for inspection. Search ranks rooms connected to campus first. The outdoor controller reports an incomplete connection before starting a route.

The outdoor walking fields use the existing player collision footprint, favor surveyed walkways, and allow a walkable connection from open ground. A field points each reachable cell toward the selected campus entrance. As the character moves, the browser reads the field at the character's new position.

## Rebuild and check

From the ascii/browser directory, use the following commands. Supply your copy of the drawings and LibreDWG executable for the first command.

```text
python extract_rooms.py "<floor plan directory>" "<path to dwgread>"
python build_walks.py
node --test navigation.test.mjs
python serve.py
```

The game reads the generated local data. The native Windows executable uses its original outdoor controls and content.
