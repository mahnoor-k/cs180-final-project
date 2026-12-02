"""Ground-level refinements in campus east/north meters. Sources are in README."""

import numpy as np
from PIL import Image
from scipy.ndimage import median_filter
from shapely.geometry import LineString, Polygon, Point
from shapely.ops import unary_union

# Material numbers are shared by the terrain baker and survey map.
CONCRETE, ASPHALT, PLAZA, GRAVEL, BRICK, STEPS = 2, 3, 4, 10, 11, 12
GATEWAY_AXIS = [(-344.54, 277.15), (-342.09, 236), (-339.84, 201.44), (-339.09, 189.33)]


def landmark_ground(paint):
    # Terrace aprons and esplanade from north-up imagery, before mapped walks.
    for surface, vertices in [
        (CONCRETE, [(-6, 45), (68, 66), (64, 83), (-11, 61)]),
        (1, [(169, 16), (201, 25), (185, 81), (154, 72)]),
        (CONCRETE, [(36, -65), (96, -48), (99, -40), (32, -59)]),
        (CONCRETE, [(45, -116), (113, -97), (115, -106), (47, -127)]),
        (PLAZA, [(23, -166), (48, -159), (57, -201), (36, -207)]),
        (
            BRICK,
            [
                (34, -201),
                (53, -197),
                (70, -252),
                (83, -251),
                (86, -289),
                (39, -298),
                (37, -259),
                (45, -251),
            ],
        ),
    ]:
        paint(Polygon(vertices).buffer(0), surface)
    # A crescent of paving follows the concave facade at the Hearst arrival.
    paint(
        Polygon(
            [
                (-359, 261),
                (-353, 240),
                (-344, 228),
                (-329, 241),
                (-330, 270),
                (-342, 278),
            ]
        ),
        CONCRETE,
    )
    paint(LineString(GATEWAY_AXIS).buffer(5.6), CONCRETE)


def esplanade(x, y):
    cross = (x - 190.53) * 0.959 + (y - 6.67) * 0.284
    along = -(x - 190.53) * 0.284 + (y - 6.67) * 0.959
    return abs(cross) < 17.4 and 8 < along < 76


def road_material(tags, default):
    surface = tags.get("surface", "")
    if tags.get("name") == "Sproul Plaza":
        return BRICK
    if (
        tags.get("highway") == "steps"
        or tags.get("pedestrian") == "steps"
        or tags.get("name") == "Savio Steps"
    ):
        return STEPS
    if surface in ("asphalt", "paved_asphalt"):
        return ASPHALT
    if surface in ("concrete", "concrete:plates"):
        return CONCRETE
    if surface in ("paving_stones", "sett", "cobblestone"):
        return PLAZA
    if surface in ("dirt", "ground", "unpaved", "gravel", "fine_gravel", "compacted"):
        return GRAVEL
    return default


def portals(features):
    corridors = []
    for tags, line, _ in features:
        if line.geom_type != "LineString" or not tags.get("highway"):
            continue
        if tags.get("tunnel") == "building_passage" or tags.get("covered") in (
            "yes",
            "colonnade",
        ):
            try:
                width = float(
                    tags.get("width", 5 if tags["highway"] == "service" else 3.4)
                )
            except ValueError:
                width = 3.4
            corridors.append(line.buffer(max(1.4, width * 0.5), cap_style="square"))
    return unary_union(corridors)


def base_geometry(building, footprint, passages):
    if building == "The Gateway":
        # The bike passage widens into the southern apron. Ease the glass jambs
        # away from the route as it emerges, keeping the full centerline clear.
        merge = [(-340.65, 213.5), (-339.84, 201.44), (-339.09, 189.33)]
        flare = Polygon(
            [(x - w, y) for (x, y), w in zip(merge, [5.55, 8.25, 9.0])]
            + [
                (x + w, y)
                for (x, y), w in reversed(list(zip(merge, [5.55, 8.25, 9.0])))
            ]
        )
        return footprint.difference(LineString(GATEWAY_AXIS).buffer(5.6).union(flare))
    return (
        footprint.difference(passages) if footprint.intersects(passages) else footprint
    )


def polygons(geometry):
    if geometry.geom_type == "Polygon":
        if not geometry.is_empty:
            yield geometry
    elif hasattr(geometry, "geoms"):
        for piece in geometry.geoms:
            yield from polygons(piece)


def aerial_ground(path, size):
    """Interpret broad clearings only. OSM land use and traced plazas overlay this."""
    im = Image.open(path).convert("RGB").resize(size, Image.Resampling.BILINEAR)
    rgb = np.asarray(im)[::-1].astype(float)
    r, g, b = rgb.transpose(2, 0, 1)
    brightness = (r + g + b) / 3
    neutral = (g - r < 7) & (g - b < 9) & (brightness > 85)
    loam = (r - g > 8) & (g - b > 12) & (brightness > 92)
    land = np.zeros(r.shape, dtype="uint8")
    land[neutral] = ASPHALT
    land[neutral & (brightness > 150)] = CONCRETE
    land[loam] = GRAVEL
    return Image.fromarray(median_filter(land, size=5))
