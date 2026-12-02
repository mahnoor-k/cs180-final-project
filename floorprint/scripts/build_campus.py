"""Convert the bounded OSM extract into renderable, routed campus data.

The interior floor graphs live separately in the website. This script only
handles outdoor geometry and a path between verified public entrances.
"""

from __future__ import annotations

import heapq
import json
import math
from pathlib import Path
import xml.etree.ElementTree as ET


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "data" / "osm-map.xml"
OUTPUT = ROOT.parent / "public" / "floorprint" / "data" / "campus.json"
LAT0 = 37.87105
LON0 = -122.25980
COS = math.cos(math.radians(LAT0))


def xy(lat: float, lon: float) -> list[float]:
    return [round((lon - LON0) * 111_320 * COS, 2), round((LAT0 - lat) * 111_320, 2)]


def dist(a: list[float], b: list[float]) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def tags(element: ET.Element) -> dict[str, str]:
    return {tag.attrib["k"]: tag.attrib["v"] for tag in element.findall("tag")}


def levels(properties: dict[str, str]) -> int:
    try:
        return max(1, min(12, round(float(properties.get("building:levels", "3")))))
    except ValueError:
        return 3


def height(properties: dict[str, str]) -> float | None:
    try:
        return round(float(properties["height"].split()[0]), 1)
    except (KeyError, ValueError):
        return None


def shortest_path(
    graph: dict[str, list[tuple[str, float, str]]],
    start: str,
    end: str,
    stairs_free: bool,
) -> list[str]:
    queue = [(0.0, start)]
    best = {start: 0.0}
    previous: dict[str, str] = {}
    while queue:
        cost, node = heapq.heappop(queue)
        if cost != best[node]:
            continue
        if node == end:
            result = [end]
            while result[-1] in previous:
                result.append(previous[result[-1]])
            return result[::-1]
        for neighbor, length, kind in graph.get(node, []):
            if stairs_free and kind == "steps":
                continue
            next_cost = cost + length * (1.15 if kind == "steps" else 1)
            if next_cost < best.get(neighbor, math.inf):
                best[neighbor] = next_cost
                previous[neighbor] = node
                heapq.heappush(queue, (next_cost, neighbor))
    return []


def main() -> None:
    root = ET.parse(SOURCE).getroot()
    source_bounds = root.find("bounds")
    assert source_bounds is not None
    min_x, max_z = xy(float(source_bounds.attrib["minlat"]), float(source_bounds.attrib["minlon"]))
    max_x, min_z = xy(float(source_bounds.attrib["maxlat"]), float(source_bounds.attrib["maxlon"]))
    def visible(point: list[float]) -> bool:
        return min_x <= point[0] <= max_x and min_z <= point[1] <= max_z

    def centered_here(points: list[list[float]]) -> bool:
        return visible([sum(p[0] for p in points) / len(points), sum(p[1] for p in points) / len(points)])
    nodes = {
        node.attrib["id"]: {
            "xy": xy(float(node.attrib["lat"]), float(node.attrib["lon"])),
            "tags": tags(node),
        }
        for node in root.findall("node")
    }
    ways = {way.attrib["id"]: way for way in root.findall("way")}
    buildings = []
    paths = []
    greens = []
    landmarks = {}
    landmark_names = {"Memorial Glade", "Faculty Glade", "Sproul Plaza", "Dwinelle Plaza", "Sather Gate", "Hearst Mining Circle"}
    graph: dict[str, list[tuple[str, float, str]]] = {}
    allowed = {"footway", "pedestrian", "path", "steps", "service", "unclassified"}

    for way in ways.values():
        properties = tags(way)
        refs = [nd.attrib["ref"] for nd in way.findall("nd")]
        coords = [nodes[ref]["xy"] for ref in refs if ref in nodes]
        if len(coords) < 2:
            continue
        if properties.get("name") in landmark_names and centered_here(coords):
            point = [round(sum(p[0] for p in coords) / len(coords), 2), round(sum(p[1] for p in coords) / len(coords), 2)]
            landmarks[properties["name"]] = {"name": properties["name"], "point": point, "kind": "place"}
        if "building" in properties and centered_here(coords):
            buildings.append({
                "id": way.attrib["id"],
                "name": properties.get("name", ""),
                "type": properties["building"],
                "campus": properties["building"] in {"university", "dormitory", "library", "bell_tower", "theatre"} or "University of California, Berkeley" in properties.get("operator", "") or "UC Berkeley" in properties.get("operator", ""),
                "levels": levels(properties),
                "height": height(properties),
                "points": coords,
            })
        if centered_here(coords) and (properties.get("landuse") == "grass" or properties.get("leisure") == "garden" or properties.get("natural") in {"wood", "shrubbery"}):
            greens.append({"points": coords, "kind": properties.get("natural", properties.get("landuse", properties.get("leisure", "green")))})
        kind = properties.get("highway")
        if kind in allowed:
            for a, b in zip(coords, coords[1:]):
                if visible(a) and visible(b):
                    paths.append({"kind": kind, "points": [a, b]})
            for a, b in zip(refs, refs[1:]):
                if a not in nodes or b not in nodes:
                    continue
                length = dist(nodes[a]["xy"], nodes[b]["xy"])
                graph.setdefault(a, []).append((b, length, kind))
                graph.setdefault(b, []).append((a, length, kind))

    for relation in root.findall("relation"):
        properties = tags(relation)
        if "building" not in properties:
            continue
        holes = []
        for member in relation.findall("member"):
            if member.attrib.get("type") != "way" or member.attrib.get("role") != "inner":
                continue
            way = ways.get(member.attrib["ref"])
            if way is None:
                continue
            points = [nodes[nd.attrib["ref"]]["xy"] for nd in way.findall("nd") if nd.attrib["ref"] in nodes]
            if len(points) > 2:
                holes.append(points)
        for member in relation.findall("member"):
            if member.attrib.get("type") != "way" or member.attrib.get("role") != "outer":
                continue
            way = ways.get(member.attrib["ref"])
            if way is None:
                continue
            points = [nodes[nd.attrib["ref"]]["xy"] for nd in way.findall("nd") if nd.attrib["ref"] in nodes]
            if len(points) > 2 and centered_here(points):
                buildings.append({
                    "id": relation.attrib["id"],
                    "name": properties.get("name", ""),
                    "type": properties["building"],
                    "campus": properties["building"] in {"university", "dormitory", "library", "bell_tower", "theatre"} or "University of California, Berkeley" in properties.get("operator", "") or "UC Berkeley" in properties.get("operator", ""),
                    "levels": levels(properties),
                    "height": height(properties),
                    "points": points,
                    "holes": holes,
                })

    for node in nodes.values():
        name = node["tags"].get("name")
        if name in landmark_names and visible(node["xy"]):
            landmarks[name] = {"name": name, "point": node["xy"], "kind": "place"}

    entrances = {
        "dwinelle": {"id": "12385509505", "name": "Dwinelle Plaza entrance", "floor": "D"},
        "wheeler": {"id": "8451378031", "name": "Wheeler south entrance", "floor": "1"},
    }
    for key, entry in entrances.items():
        entry["point"] = nodes[entry["id"]]["xy"]
        entry["latlon"] = [
            round(LAT0 - entry["point"][1] / 111_320, 7),
            round(LON0 + entry["point"][0] / (111_320 * COS), 7),
        ]

    outdoor_routes = {}
    route_refs = {}
    for mode, stairs_free in (("stairs", False), ("elevator", True)):
        eligible = set()
        for node, edges in graph.items():
            if any(kind != "steps" for _, _, kind in edges):
                eligible.add(node)
        if not stairs_free:
            eligible = set(graph)
        start = min(eligible, key=lambda ref: dist(nodes[ref]["xy"], entrances["dwinelle"]["point"]))
        end = min(eligible, key=lambda ref: dist(nodes[ref]["xy"], entrances["wheeler"]["point"]))
        refs = shortest_path(graph, start, end, stairs_free)
        if not refs:
            raise RuntimeError(f"No OSM walking path for {mode}")
        route = [entrances["dwinelle"]["point"]]
        route.extend(nodes[ref]["xy"] for ref in refs)
        route.append(entrances["wheeler"]["point"])
        outdoor_routes[mode] = {
            "points": route,
            "meters": round(sum(dist(a, b) for a, b in zip(route, route[1:])), 1),
            "snaps": [
                round(dist(nodes[start]["xy"], entrances["dwinelle"]["point"]), 1),
                round(dist(nodes[end]["xy"], entrances["wheeler"]["point"]), 1),
            ],
        }
        route_refs[mode] = (start, end)

    # Keep only destinations reachable from the Dwinelle entrance. This also
    # avoids offering neighboring city buildings with no connected campus path.
    connected = set()
    pending = [entrances["dwinelle"]["id"]]
    while pending:
        current = pending.pop()
        if current in connected:
            continue
        connected.add(current)
        pending.extend(neighbor for neighbor, _, _ in graph.get(current, []) if neighbor not in connected)
    walk_refs = [ref for ref in connected if visible(nodes[ref]["xy"])]
    walk_refs.sort()
    walk_index = {ref: i for i, ref in enumerate(walk_refs)}
    accessible = set()
    pending = [route_refs["elevator"][0]]
    while pending:
        current = pending.pop()
        if current in accessible:
            continue
        accessible.add(current)
        pending.extend(neighbor for neighbor, _, kind in graph.get(current, []) if kind != "steps" and neighbor not in accessible)
    accessible_refs = [ref for ref in walk_refs if ref in accessible]
    walk_edges = []
    for ref in walk_refs:
        for neighbor, _, kind in graph.get(ref, []):
            if neighbor in walk_index and walk_index[ref] < walk_index[neighbor]:
                walk_edges.append([walk_index[ref], walk_index[neighbor], 1 if kind == "steps" else 0])
    destinations = []
    seen_names = set()
    for building in sorted(buildings, key=lambda item: item["name"]):
        name = building["name"]
        if not name or not building["campus"] or name in seen_names:
            continue
        if len(name) < 5 or "Fraternity" in name or (building["type"] == "theatre" and not any(word in name for word in ("Greek", "Zellerbach"))):
            continue
        seen_names.add(name)
        center = [sum(p[0] for p in building["points"]) / len(building["points"]), sum(p[1] for p in building["points"]) / len(building["points"])]
        closest = min(accessible_refs, key=lambda ref: dist(nodes[ref]["xy"], center))
        snap = dist(nodes[closest]["xy"], center)
        if snap <= 85:
            destinations.append({"id": building["id"], "name": name, "point": [round(center[0], 2), round(center[1], 2)], "node": walk_index[closest], "snap": round(snap, 1)})

    payload = {
        "origin": {"latitude": LAT0, "longitude": LON0},
        "bounds": {"minX": min_x, "maxX": max_x, "minZ": min_z, "maxZ": max_z},
        "attribution": "© OpenStreetMap contributors · ODbL 1.0",
        "source": "https://www.openstreetmap.org/copyright",
        "buildings": buildings,
        "paths": paths,
        "greens": greens,
        "trees": [node["xy"] for node in nodes.values() if node["tags"].get("natural") == "tree" and visible(node["xy"])],
        "entrances": entrances,
        "outdoorRoutes": outdoor_routes,
        "walkGraph": {"nodes": [nodes[ref]["xy"] for ref in walk_refs], "edges": walk_edges},
        "entranceWalkNodes": {"dwinelle": walk_index[route_refs["elevator"][0]], "wheeler": walk_index[route_refs["elevator"][1]]},
        "destinations": destinations,
        "landmarks": list(landmarks.values()),
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"{len(buildings)} buildings, {len(paths)} paths")
    print(f"{len(destinations)} campus destinations, {len(walk_refs)} walk nodes, {len(walk_edges)} walk edges")
    for mode, route in outdoor_routes.items():
        print(mode, route["meters"], "m", len(route["points"]), "points")
        print(mode, "entrance snaps", route["snaps"], "m")


if __name__ == "__main__":
    main()
