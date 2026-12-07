"""Build metric campus layers from the bundled OSM and Terrarium snapshots."""

from pathlib import Path
import sys
import math
import json
import gzip
import random
import re
import urllib.request
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT.parent / ".builddeps"))
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import map_coordinates, gaussian_filter, distance_transform_edt
from shapely.geometry import Polygon, LineString, Point, box
from shapely.geometry.polygon import orient
from shapely.ops import polygonize, unary_union
from shapely import constrained_delaunay_triangles
from deck_mesh import join_deck, join_stairs
from campus_sites import (
    landmark_ground,
    road_material,
    portals,
    base_geometry,
    polygons,
    GATEWAY_AXIS,
    aerial_ground,
    esplanade,
)

DATA = ROOT / "data"
SOURCE = DATA / "source"
LAT, LON = 37.872, -122.260
MX = 111320 * math.cos(math.radians(LAT))
MY = 110990.0
WEST, SOUTH, W, H = -590, -515, 1292, 988
BBOX = "-122.2667,37.8674,-122.2520,37.8762"


def fetch(url, path):
    if not path.exists():
        with urllib.request.urlopen(url, timeout=90) as r:
            data = r.read()
        tmp = path.with_suffix(".part")
        tmp.write_bytes(data)
        tmp.replace(path)


def elevation():
    yy, xx = np.mgrid[:H, :W]
    lon = LON + (xx + WEST) / MX
    lat = LAT + (yy + SOUTH) / MY
    zoom = 15
    factor = 2**zoom * 256
    u = (lon + 180) / 360 * factor
    v = (1 - np.arcsinh(np.tan(np.deg2rad(lat))) / np.pi) * 0.5 * factor
    x0, x1 = int(u.min() // 256), int(u.max() // 256)
    y0, y1 = int(v.min() // 256), int(v.max() // 256)
    mosaic = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), "f")
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            name = f"{zoom}-{x}-{y}.png"
            fetch(
                f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{zoom}/{x}/{y}.png",
                SOURCE / name,
            )
            a = np.asarray(Image.open(SOURCE / name).convert("RGB"), dtype="f")
            mosaic[
                (y - y0) * 256 : (y - y0 + 1) * 256, (x - x0) * 256 : (x - x0 + 1) * 256
            ] = a[:, :, 0] * 256 + a[:, :, 1] + a[:, :, 2] / 256 - 32768
    return map_coordinates(
        mosaic, [v - y0 * 256 - 0.5, u - x0 * 256 - 0.5], order=1, mode="nearest"
    ).astype("f")


def num(s, default):
    m = re.search(r"\d+(?:\.\d+)?", str(s or ""))
    return float(m[0]) if m else default


def tags(e):
    return {a.get("k"): a.get("v") for a in e.findall("tag")}


def rounded(coords):
    return [[round(x, 2), round(y, 2)] for x, y in coords]


def run():
    SOURCE.mkdir(exist_ok=True, parents=True)
    src = SOURCE / "campus.osm.gz"
    if not src.exists():
        raw = SOURCE / "campus.osm"
        fetch("https://api.openstreetmap.org/api/0.6/map?bbox=" + BBOX, raw)
        with gzip.open(src, "wb") as f:
            f.write(raw.read_bytes())
        raw.unlink()
    root = ET.parse(gzip.open(src)).getroot()
    nodes = {
        n.get("id"): (
            (float(n.get("lon")) - LON) * MX,
            (float(n.get("lat")) - LAT) * MY,
        )
        for n in root.findall("node")
    }
    ways = {
        w.get("id"): (tags(w), [nodes[k.get("ref")] for k in w.findall("nd")])
        for w in root.findall("way")
    }
    features = []
    skip = set()
    for r in root.findall("relation"):
        t = tags(r)
        if t.get("type") != "multipolygon":
            continue
        roles = {
            k: [
                (m.get("ref"), ways[m.get("ref")][1])
                for m in r.findall("member")
                if m.get("role") == k and m.get("ref") in ways
            ]
            for k in ["outer", "inner"]
        }
        outer = list(
            polygonize([LineString(v) for _, v in roles["outer"] if len(v) > 1])
        )
        inside = list(
            polygonize([LineString(v) for _, v in roles["inner"] if len(v) > 1])
        )
        for g in outer:
            if inside:
                g = g.difference(unary_union(inside))
            if g.geom_type == "Polygon":
                features.append((t, g, int(r.get("id"))))
        if outer and "building" in t:
            skip.update(i for i, _ in roles["outer"])
    for k, (t, p) in ways.items():
        if len(p) < 2 or k in skip:
            continue
        is_area = (
            p[0] == p[-1]
            and len(p) > 3
            and (
                not t.get("highway") or t.get("area") == "yes" or t.get("area:highway")
            )
        )
        g = Polygon(p).buffer(0) if is_area else LineString(p)
        features.append((t, g, int(k)))
    bound = box(WEST, SOUTH, WEST + W, SOUTH + H)
    features = [f for f in features if not f[1].is_empty and f[1].intersects(bound)]
    # Keep the contiguous Campus Park parcel and its perimeter sidewalks.
    core = max(
        (g for t, g, ident in features if ident == 2814221), key=lambda g: g.area
    )
    campus = core.buffer(8).intersection(bound)
    trimmed = []
    for t, g, ident in features:
        if (
            not campus.intersects(g)
            or t.get("name") == "Main Stacks"
            or t.get("location") == "underground"
        ):
            continue
        if campus.covers(g):
            trimmed.append((t, g, ident))
        elif g.geom_type == "LineString":
            clipped = campus.intersection(g)
            trimmed.extend(
                (t, part, ident)
                for part in getattr(clipped, "geoms", [clipped])
                if part.geom_type == "LineString" and part.length > 0.4
            )
        elif g.geom_type == "Polygon":
            if t.get("building") and not campus.covers(g.representative_point()):
                continue
            trimmed.extend(
                (t, part, ident) for part in polygons(g.intersection(campus))
            )
    features = trimmed
    from lidar import Survey

    if not (SOURCE / "alameda-samples.npz").exists():
        from fetch_lidar import run as fetch_points

        fetch_points()
    survey = Survey(SOURCE / "alameda-samples.npz", elevation(), WEST, SOUTH)
    dem = survey.dem
    ground = aerial_ground(SOURCE / "naip-campus.jpg", (W * 2, H * 2))
    draw = ImageDraw.Draw(ground)

    def pixels(coords, scale=2):
        return [((x - WEST) * scale, (y - SOUTH) * scale) for x, y in coords]

    def paint(g, k):
        if g.geom_type == "Polygon":
            draw.polygon(pixels(g.exterior.coords), fill=k)
            for ring in g.interiors:
                draw.polygon(pixels(ring.coords), fill=0)
        elif g.geom_type.startswith("Multi"):
            for sub in g.geoms:
                paint(sub, k)

    def line(g, k, w):
        p = pixels(g.coords)
        draw.line(p, fill=k, width=max(2, round(w * 2)), joint="curve")

    passages = portals(features)
    traffic = []
    rights = []
    mapped_decks = unary_union(
        [
            g
            for t, g, _ in features
            if t.get("bridge") == "yes" and g.geom_type == "LineString"
        ]
    )
    shelters = []
    stairways = []
    walk_paths = []
    bases = []
    buildings = []
    bpolys = []
    trees = []
    lamps = []
    benches = []
    fences = []
    paths = []
    creeks = []
    decks = []
    gate = None
    rng = random.Random(1868)
    for t, g, id in features:
        if g.geom_type == "Polygon":
            if t.get("natural") in ["wood", "scrub"] or t.get("landuse") in [
                "forest",
                "flowerbed",
            ]:
                paint(g, 6)
            if t.get("leisure") == "pitch":
                paint(g, 8)
            if (
                t.get("landuse") in ["grass", "meadow", "recreation_ground"]
                or t.get("natural") == "grassland"
            ):
                paint(g, 1)
            if t.get("amenity") == "parking" or t.get("area:highway"):
                paint(
                    g,
                    road_material(
                        t,
                        2 if t.get("area:highway") in ("footway", "pedestrian") else 3,
                    ),
                )
    landmark_ground(paint)
    for t, g, id in features:
        if (
            t.get("waterway") in ("stream", "river")
            and g.geom_type == "LineString"
            and t.get("tunnel") not in ("yes", "culvert")
            and t.get("layer") != "-1"
        ):
            line(g, 7, 9)
            line(g, 5, 4.6)
            creeks.append(rounded(g.simplify(0.7).coords))
        if g.geom_type == "Polygon" and (t.get("natural") == "water" or t.get("water")):
            paint(g, 5)
    for t, g, id in sorted(
        features,
        key=lambda f: (f[0].get("bridge") == "yes", f[1].geom_type == "LineString"),
    ):
        hw = t.get("highway")
        if (
            hw
            and t.get("indoor") != "yes"
            and hw
            not in (
                "platform",
                "elevator",
                "construction",
                "proposed",
                "corridor",
            )
        ):
            k = (
                4
                if hw in ("pedestrian", "steps")
                else 2
                if hw in ("path", "footway", "cycleway", "bridleway")
                else 3
            )
            w = num(
                t.get("width"),
                5.8 if k == 4 else 2.6 if k == 2 else 4.5 if hw == "service" else 8.2,
            )
            k = road_material(t, k)
            if esplanade(g.centroid.x, g.centroid.y) and k in (2, 4):
                k = 13 if t.get("surface") != "stepping_stones" else 2
            if t.get("name") == "Sproul Plaza":
                w = 20
            if t.get("name") == "Sather Road":
                w = 18.8 if t.get("bridge") == "yes" else 8.2
            if t.get("bridge") == "yes":
                k = 9
            floor_number = num(t.get("level", t.get("level:ref")), 0)
            elevated = k == 9 and floor_number >= 1
            if g.geom_type == "Polygon":
                paint(g, k)
                if k == 12:
                    # Fit a flight between the high and low sides of its surveyed polygon.
                    corners = np.array(g.minimum_rotated_rectangle.exterior.coords)[:4]
                    sides = (corners + np.roll(corners, -1, axis=0)) * 0.5
                    zs = [
                        dem[
                            np.clip(round(y - SOUTH), 0, H - 1),
                            np.clip(round(x - WEST), 0, W - 1),
                        ]
                        for x, y in sides
                    ]
                    pair = max(
                        (0, 1),
                        key=lambda j: (
                            abs(zs[j + 2] - zs[j])
                            / max(1, np.linalg.norm(sides[j + 2] - sides[j]))
                        ),
                    )
                    stairways.append(
                        dict(
                            path=rounded([sides[pair], sides[pair + 2]]),
                            width=float(
                                np.linalg.norm(corners[pair] - corners[(pair + 1) % 4])
                            ),
                        )
                    )
            elif g.geom_type == "LineString":
                if not elevated:
                    line(g, k, w)
                coords = rounded(g.simplify(0.35).coords)
                if t.get("tunnel") == "building_passage" or t.get("covered") in (
                    "yes",
                    "colonnade",
                ):
                    rights.append(coords)
                if k == 12:
                    for a, b in zip(coords, coords[1:]):
                        stairways.append(dict(path=[a, b], width=w))
                if (
                    hw in ("footway", "path", "pedestrian", "steps")
                    and t.get("indoor") != "yes"
                ):
                    walk_paths.append(coords)
                if t.get("name") in (
                    "Hearst Avenue",
                    "Bancroft Way",
                    "Oxford Street",
                    "Gayley Road",
                ) and hw in (
                    "primary",
                    "secondary",
                    "tertiary",
                    "residential",
                    "unclassified",
                    "cycleway",
                ):
                    traffic.append(dict(path=coords, bike=hw == "cycleway"))
                if g.length > 6:
                    paths.append(rounded(g.simplify(1).coords))
                if k == 9 and not t.get("tunnel"):
                    pts = np.array(g.coords)
                    if np.all(
                        (pts[:, 0] > WEST)
                        & (pts[:, 0] < WEST + W - 1)
                        & (pts[:, 1] > SOUTH)
                        & (pts[:, 1] < SOUTH + H - 1)
                    ):
                        z0 = dem[round(pts[0, 1] - SOUTH), round(pts[0, 0] - WEST)]
                        z1 = dem[round(pts[-1, 1] - SOUTH), round(pts[-1, 0] - WEST)]
                        ds = np.r_[
                            0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))
                        ]
                        decks.append(
                            dict(
                                path=[
                                    [
                                        round(float(x), 2),
                                        round(float(y), 2),
                                        round(
                                            float(
                                                z0
                                                + (z1 - z0) * d / max(0.01, ds[-1])
                                                + (
                                                    3.6 * floor_number
                                                    if elevated
                                                    else 0
                                                )
                                                + 0.12
                                            ),
                                            2,
                                        ),
                                    ]
                                    for (x, y), d in zip(pts, ds)
                                ],
                                raised=elevated,
                                width=w,
                            )
                        )
                    for off in () if elevated else (-w / 2, w / 2):
                        rail = g.offset_curve(off)
                        if rail.geom_type == "LineString":
                            fences.append([rounded(rail.coords), "rail"])
        if (
            t.get("barrier") in ("fence", "hedge", "guard_rail", "retaining_wall")
            and g.geom_type == "LineString"
        ):
            fences.append([rounded(g.simplify(0.4).coords), t["barrier"]])
        if (
            t.get("building") == "roof"
            and g.geom_type == "Polygon"
            and t.get("location") != "roof"
        ):
            shelters.append(
                dict(
                    ring=rounded(g.exterior.coords),
                    height=num(t.get("min_height"), 3.2),
                )
            )
        if (
            "building" not in t
            or t.get("building") in ("roof", "construction", "no")
            or g.geom_type != "Polygon"
            or g.area < 7
        ):
            continue
        g = g.simplify(0.38, preserve_topology=True)
        name = t.get("name", "")
        bpolys.append(g)
        base = base_geometry(name, g, passages)
        if (
            t.get("layer") == "1"
            and mapped_decks.intersection(g).length > g.length * 0.25
        ):
            base = Polygon()
        bases.append(base)
        levels = num(
            t.get("building:levels"), 3 if t.get("building") == "university" else 2
        )
        ht = num(t.get("height"), levels * 3.75 + 0.55)
        style = (
            "tower"
            if "Sather Tower" in name
            else "doe"
            if name == "Doe Memorial Library"
            else "victorian"
            if name == "South Hall"
            else "classical"
            if any(
                x in name
                for x in (
                    "Wheeler",
                    "California Hall",
                    "Durant Hall",
                    "Hearst Memorial",
                    "Sproul Hall",
                    "Hilgard",
                    "Giannini",
                    "Haviland",
                    "Wellman",
                    "Valley Life",
                    "Bancroft Library",
                    "Philosophy Hall",
                    "Stephens Hall",
                    "McLaughlin",
                )
            )
            else "brick"
            if any(
                x in name for x in ("Gilman", "Moses", "Senior Hall", "Faculty Club")
            )
            else "modern"
            if levels >= 4
            else "stucco"
        )
        roof = (
            survey.roof(g.buffer(-0.65))
            if g.buffer(-0.65).geom_type == "Polygon" and not g.buffer(-0.65).is_empty
            else None
        )
        hsource = (
            "osm height"
            if "height" in t
            else "osm levels"
            if "building:levels" in t
            else "estimate"
        )
        if roof and "height" not in t:
            ground_z = dem[
                np.clip(round(g.centroid.y - SOUTH), 0, H - 1),
                np.clip(round(g.centroid.x - WEST), 0, W - 1),
            ]
            candidate = roof[0] - ground_z
            if 2.2 < candidate < 88:
                ht = float(candidate)
                hsource = "lidar roof"
        if name in ("The Gateway", "Undergraduate Academic Building"):
            levels = 5
            ht = 24.5 if name == "The Gateway" else 19.8
            style = "gateway" if name == "The Gateway" else "modern"
            hsource = "post-survey landmark model"
        if name in ("Press Coffee", "Blackberry Canyon Gate"):
            ht, levels, hsource = 3.15, 1, "single-story kiosk"
        if style == "doe":
            ht = 19.6
            hsource = "landmark model"
        g = orient(g, sign=1)
        tri = constrained_delaunay_triangles(g)
        buildings.append(
            dict(
                lower=[
                    [rounded(piece.exterior.coords)]
                    + [rounded(h.coords) for h in piece.interiors]
                    for piece in polygons(base)
                ]
                if not base.equals(g)
                else None,
                name=name,
                id=id,
                style=style,
                height=round(ht, 2),
                levels=levels,
                measured="height" in t,
                roofSamples=roof,
                heightSource=hsource,
                rings=[rounded(g.exterior.coords)]
                + [rounded(r.coords) for r in g.interiors],
                tri=[rounded(tg.exterior.coords)[:3] for tg in tri.geoms],
                center=rounded([g.centroid.coords[0]])[0],
            )
        )
        if (
            roof
            and hsource == "lidar roof"
            and name
            not in (
                "Haas Pavilion",
                "South Hall",
                "Wheeler Hall",
                "Wellman Hall",
                "Grimes Engineering Center",
                "Hearst Greek Theatre",
                "Spieker Aquatics Complex",
                "Bancroft Dance Studio",
                "Faculty Club",
                "Senior Hall",
                "North Gate Hall",
                "Women's Faculty Club",
                "Bowles Hall",
            )
        ):
            buildings[-1]["upper"] = survey.upper_roofs(g, roof)

    # Quantize surveyed inclines into landings and treads over the DEM.
    # The walker and both cameras therefore use the same step elevations.
    stair_fields = []
    for flight in stairways:
        a, b = np.array(flight["path"])
        d = b - a
        length = np.linalg.norm(d)
        if (
            length < 1
            or length > 65
            or not all(
                WEST + 1 < x < WEST + W - 2 and SOUTH + 1 < y < SOUTH + H - 2
                for x, y in [a, b]
            )
        ):
            continue
        za, zb = [dem[round(y - SOUTH), round(x - WEST)] for x, y in [a, b]]
        if abs(zb - za) < 0.32:
            continue
        rise = float(zb - za)
        stair_fields.append(
            dict(
                path=[[*a, float(za)], [*b, float(zb)]],
                width=flight["width"],
                count=max(2, round(abs(rise) / 0.16)),
            )
        )
    for center, normal, span, run, rise in [
        ((-188.68, 140.84), (0.882, -0.471), 13.6, 4.4, 1.18),
        ((-155.4, -289.6), (0.987, 0.16), 19.4, 5.1, 1.08),
        ((118.97, 34.86), (0.959, 0.284), 8.7, 3.8, 0.92),
        ((-114.85, -36.45), (0.959, 0.284), 7.2, 3.2, 0.88),
    ]:
        p = np.array(center)
        n = np.array(normal)
        footprint = min(bpolys, key=lambda g: g.distance(Point(p)))
        # Continue the top tread to the doorway. At Haas the historic portal
        # projects into the OSM outline, so locate its actual exterior plane.
        advance = 0.0
        while advance < 5 and footprint.covers(Point(p + n * advance)):
            advance += 0.15
        inner = p + n * (advance + 0.18)
        outer = inner + n * (run + 1)
        # The OSM stair axes at Giannini and Bancroft describe the same flight.
        # Preserve their foot-of-stair position and give each flight one mesh.
        axis = LineString([inner, outer])
        existing = []
        for flight in stair_fields:
            ends = np.asarray(flight["path"])[:, :2]
            direction = ends[1] - ends[0]
            length = np.linalg.norm(direction)
            mapped = LineString(ends)
            if (
                length > 0
                and abs(direction @ n) / length > 0.91
                and axis.buffer(1.4).covers(mapped.centroid)
            ):
                offset = max((end - inner) @ n for end in ends)
                if offset > (outer - inner) @ n:
                    outer = inner + n * offset
            else:
                existing.append(flight)
        stair_fields = existing

        def grade(q):
            return float(
                map_coordinates(dem, [[q[1] - SOUTH], [q[0] - WEST]], order=1)[0]
            )

        lower = grade(outer)
        top = max(grade(inner) + 0.56, lower + rise)
        stair_fields.append(
            dict(
                path=[[*outer, lower], [*inner, top]],
                width=span,
                count=max(4, round((top - lower) / 0.16)),
            )
        )
    for b in buildings:
        if b["name"] not in ("South Hall", "Wheeler Hall"):
            continue
        ring = np.array(b["rings"][0])
        x, y = b["center"]
        floor_z = float(map_coordinates(dem, [[y - SOUTH], [x - WEST]], order=1)[0])
        for a, c in zip(ring, ring[1:]):
            delta = c - a
            length = np.linalg.norm(delta)
            if length < 1:
                continue
            u = delta / length
            n = np.array([u[1], -u[0]])
            center = (a + c) / 2
            if b["name"] == "South Hall" and n[0] < -0.55 and length > 19:
                flight = [
                    [*(center + n * 7.54), floor_z],
                    [*(center + n * 3.15), floor_z + 2.47],
                ]
                stair_fields.append(
                    dict(path=flight, width=4.88, count=13, modeled=True)
                )
                stair_fields.append(
                    dict(
                        path=[
                            [*(center + n * 3.15), floor_z + 2.51],
                            [*center, floor_z + 2.51],
                        ],
                        width=7.5,
                        count=1,
                        modeled=True,
                    )
                )
            if b["name"] == "Wheeler Hall" and n[1] < -0.75 and length > 55:
                bot = center + n * 5.83
                top = center + n * 0.8
                base = float(
                    map_coordinates(dem, [[bot[1] - SOUTH], [bot[0] - WEST]], order=1)[
                        0
                    ]
                )
                stair_fields.append(
                    dict(
                        path=[
                            [*bot, min(base, floor_z - 0.55) + 0.13],
                            [*top, floor_z + 0.90],
                        ],
                        width=length * 0.76,
                        count=10,
                        modeled=True,
                    )
                )
    mask = Image.new("L", (W * 2, H * 2))
    dm = ImageDraw.Draw(mask)
    for g in bpolys:
        dm.polygon(pixels(g.exterior.coords), fill=1)
        for ring in g.interiors:
            dm.polygon(pixels(ring.coords), fill=0)
    ga = np.array(ground)
    occ = np.array(mask)
    # The previous building and construction site predate the new courtyard.
    gw = next(g for b, g in zip(buildings, bpolys) if b["name"] == "The Gateway")
    dm.polygon(pixels(gw.convex_hull.buffer(2).exterior.coords), fill=1)
    edge = Image.new("L", ground.size)
    ImageDraw.Draw(edge).polygon(pixels(campus.exterior.coords), fill=1)
    outside = np.asarray(edge) == 0
    survey_mask = np.array(mask)
    survey_mask[outside] = 1
    mask = Image.new("L", ground.size)
    dm = ImageDraw.Draw(mask)
    for base in bases:
        for piece in polygons(base):
            dm.polygon(pixels(piece.exterior.coords), fill=1)
            for hole in piece.interiors:
                dm.polygon(pixels(hole.coords), fill=0)
    occ = np.array(mask)
    del draw, mask, dm

    def within(x, y):
        return WEST + 1 < x < WEST + W - 1 and SOUTH + 1 < y < SOUTH + H - 1

    def at(a, x, y):
        return a[int((y - SOUTH) * 2), int((x - WEST) * 2)]

    for n in root.findall("node"):
        t = tags(n)
        x, y = nodes[n.get("id")]
        if not within(x, y) or at(outside, x, y):
            continue
        if t.get("natural") == "tree":
            trees.append([x, y, rng.uniform(7, 15), rng.randrange(5)])
        if t.get("entrance") in ("yes", "main", "secondary", "library"):
            point = Point(x, y)
            matches = [
                (g.boundary.distance(point), i)
                for i, g in enumerate(bpolys)
                if g.boundary.distance(point) < 1.35
            ]
            if matches:
                distance, i = min(matches)
                buildings[i].setdefault("doors", []).append(
                    [round(x, 2), round(y, 2), t["entrance"] == "main"]
                )
        if t.get("highway") == "street_lamp":
            lamps.append([x, y])
        if t.get("amenity") == "bench":
            benches.append([x, y])
        if t.get("name") == "Sather Gate":
            gate = [x, y]
    # Match mapped stems to the measured canopy where the two surveys overlap.
    glade = next(g for t, g, i in features if t.get("name") == "Memorial Glade")
    trees = survey.canopy(survey_mask, ga, trees, glade, DATA / "canopy.npz")
    lamps = [p for p in lamps if within(*p) and not at(occ, *p)]
    # Additional terrace features are artistic reconstructions of its formal axis.
    for u in [5, 23, 46, 64]:
        lamps.append([0.959 * u - 0.284 * 10, 49 + 0.284 * u + 0.959 * 10])
    for u in [8, 60]:
        benches.append([0.959 * u - 0.284 * 12, 49 + 0.284 * u + 0.959 * 12])
    # Tree platforms with seats on all four sides in the Dwinelle forecourt.
    plaza_planters = [(-14, -173), (-28, -145), (-22, -139), (-8, -135)]
    # Shadow maps are world-space, with sun from the southwest.
    shadow = Image.new("L", (W * 2, H * 2))
    sd = ImageDraw.Draw(shadow)
    from shapely.affinity import translate

    for b, g in zip(buildings, bpolys):
        dx, dy = b["height"] * 0.53, b["height"] * 0.36
        sh = unary_union(
            [g, translate(g, dx, dy)]
            + [
                Polygon([a, c, (c[0] + dx, c[1] + dy), (a[0] + dx, a[1] + dy)])
                for a, c in zip(g.exterior.coords, list(g.exterior.coords)[1:])
                if a != c
            ]
        )
        for poly in [sh] if sh.geom_type == "Polygon" else sh.geoms:
            if poly.geom_type == "Polygon":
                sd.polygon(pixels(poly.exterior.coords), fill=160)
    for x, y, h, kind in trees:
        r = h * (0.22 if kind == 3 else 0.36)
        px = (x + 0.46 * h - WEST) * 2
        py = (y + 0.31 * h - SOUTH) * 2
        sd.ellipse((px - r * 2.7, py - r * 1.7, px + r * 2.7, py + r * 1.7), fill=128)
    sh = np.asarray(shadow)
    soft = gaussian_filter(sh.astype("f"), 3)
    glow = np.zeros_like(sh)
    # Mapped fountain rim and pool survive the surrounding plaza fill.
    gx, gy = 45.185, -269.994
    basin = Image.fromarray(ga)
    pen = ImageDraw.Draw(basin)
    basin_box = pixels([(gx - 3.05, gy - 3.05), (gx + 3.05, gy + 3.05)])
    pen.ellipse(basin_box, fill=5)
    for t, g, _ in features:
        if (
            t.get("leisure") == "swimming_pool"
            and t.get("location") != "roof"
            and g.geom_type == "Polygon"
        ):
            pen.polygon(pixels(g.exterior.coords), fill=5)
    ga = np.array(basin)
    for p in [*trees, *lamps, *benches]:
        for i in range(len(p)):
            p[i] = round(p[i], 2)
    ga[outside] = 14
    fields = np.stack([ga, (0.45 * sh + 0.55 * soft).astype("B"), glow, occ], axis=2)
    Image.fromarray(fields).save(DATA / "ground.png")
    # Physics uses the same land cover and footprint holes as rendering.
    blocked = (occ > 0) | (ga == 5)
    for x, y, h, k in trees:
        if within(x, y):
            blocked[
                max(0, int((y - SOUTH) * 2) - 1) : int((y - SOUTH) * 2) + 1,
                max(0, int((x - WEST) * 2) - 1) : int((x - WEST) * 2) + 1,
            ] = True
    # Only the two side rails of each bridge are barriers. Its deck stays open.
    obstacles = Image.fromarray(blocked.astype("B"))
    od = ImageDraw.Draw(obstacles)
    for path, kind in fences:
        if kind in ("fence", "rail", "guard_rail", "hedge") and len(path) > 1:
            od.line(pixels(path), fill=1, width=1 if kind != "hedge" else 2)

    def disk(x, y, r):
        u = (x - WEST) * 2
        v = (y - SOUTH) * 2
        od.ellipse((u - r * 2, v - r * 2, u + r * 2, v + r * 2), fill=1)

    for roof in shelters:
        corners = Polygon(roof["ring"]).minimum_rotated_rectangle.exterior.coords
        for x, y in list(corners)[:4]:
            disk(x, y, 0.18)
    for t in (-10, -5.3, 5.3, 10):
        disk(gate[0] + 0.959 * t, gate[1] + 0.284 * t, 0.58)
    for x, y in plaza_planters:
        corners = [(x + .959*a - .284*b, y + .284*a + .959*b)
                   for a,b in [(-2,-1.6),(2,-1.6),(2,1.6),(-2,1.6)]]
        od.polygon(pixels(corners), fill=1)
    for x, y in benches:
        od.line(pixels([(x - 0.93, y - 0.27), (x + 0.93, y + 0.27)]), fill=1, width=1)
    for x, y in lamps:
        disk(x, y, 0.14)
    for start, end in [(1.2, 24.0), (45.3, 68.1)]:
        od.line(
            pixels(
                [
                    (u * 0.959 - 0.282 * 14.3 - 0.07, u * 0.282 + 0.959 * 14.3 + 49.12)
                    for u in (start, end)
                ]
            ),
            fill=1,
            width=1,
        )
    for t in (8, 57):
        xy = (
            np.array([-0.07, 49.12])
            + np.array([0.959, 0.282]) * t
            + np.array([-0.282, 0.959]) * 10.9
        )
        od.polygon(
            pixels(
                [
                    xy + np.array([0.959, 0.282]) * u + np.array([-0.282, 0.959]) * v
                    for u, v in [(-4.2, -1.85), (4.2, -1.85), (4.2, 1.85), (-4.2, 1.85)]
                ]
            ),
            fill=1,
        )
    # Keep the center of a mapped crossing clear where two adjoining rails
    # overlap at a joint, or an older lidar trunk falls in a newer underpass.
    lanes = Image.new("L", ground.size)
    ld = ImageDraw.Draw(lanes)
    for path in rights:
        ld.line(pixels(path), fill=1, width=4, joint="curve")
    for deck in decks:
        if not deck.get("raised"):
            ld.line(
                pixels([p[:2] for p in deck["path"]]), fill=1, width=4, joint="curve"
            )
    main_lane = (np.asarray(lanes) > 0) & (occ == 0) & (ga != 5)
    adjusted = np.asarray(obstacles).copy()
    adjusted[main_lane] = 0
    adjusted[outside] = 1
    obstacles = Image.fromarray(adjusted)
    blocked = distance_transform_edt(np.asarray(obstacles) == 0) <= 0.88
    # Spatial arrays are south-up intentionally, so row indices increase with northing.
    dem.astype("<f4").tofile(DATA / "terrain.bin")
    np.packbits(blocked.ravel(), bitorder="little").tofile(DATA / "collision.bin")
    seats = []
    for cx, cy in [
        (25, 113),
        (27, 112),
        (31, 122),
        (41, 119),
        (43, 120),
        (55, 124),
        (62, 131),
        (19, 116),
        (52, 132),
    ]:
        options = [
            (cx + i, cy + j)
            for i in range(-7, 8)
            for j in range(-7, 8)
            if at(ga, cx + i, cy + j) == 1
            and not at(blocked, cx + i, cy + j)
            and all((cx + i - x) ** 2 + (cy + j - y) ** 2 > 2 for x, y in seats)
        ]
        if options:
            seats.append(
                min(options, key=lambda pt: (pt[0] - cx) ** 2 + (pt[1] - cy) ** 2)
            )
    world = dict(
        west=WEST,
        south=SOUTH,
        w=W,
        h=H,
        origin=[LON, LAT],
        buildings=buildings,
        trees=trees,
        lamps=lamps,
        benches=benches,
        plazaPlanters=plaza_planters,
        fences=fences,
        decks=[join_deck(deck) for deck in decks]+join_stairs(stair_fields),
        paths=paths,
        walks=walk_paths,
        traffic=traffic,
        passagePaths=rights,
        shelters=shelters,
        stairs=stair_fields,
        lawnSeats=seats,
        creeks=creeks,
        gate=gate,
        glade=rounded(glade.exterior.coords),
    )
    (DATA / "world.json").write_text(
        json.dumps(world, separators=(",", ":")), encoding="utf8"
    )
    print(
        "Buildings",
        len(buildings),
        "trees",
        len(trees),
        "lamps",
        len(lamps),
        "gate",
        gate,
        "ground",
        dem.min(),
        dem.max(),
        flush=True,
    )


if __name__ == "__main__":
    run()
