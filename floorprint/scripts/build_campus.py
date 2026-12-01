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
    graph: dict[str, list[tuple[str, float, str]]] = {}
    allowed = {"footway", "pedestrian", "path", "steps", "service", "unclassified"}

    for way in ways.values():
        properties = tags(way)
        refs = [nd.attrib["ref"] for nd in way.findall("nd")]
        coords = [nodes[ref]["xy"] for ref in refs if ref in nodes]
        if len(coords) < 2:
            continue
        if "building" in properties:
            buildings.append({
                "id": way.attrib["id"],
                "name": properties.get("name", ""),
                "type": properties["building"],
                "levels": int(properties.get("building:levels", "3").split(".")[0]),
                "points": coords,
            })
        if properties.get("landuse") == "grass" or properties.get("leisure") == "garden" or properties.get("natural") in {"wood", "shrubbery"}:
            greens.append({"points": coords, "kind": properties.get("natural", properties.get("landuse", properties.get("leisure", "green")))})
        kind = properties.get("highway")
        if kind in allowed:
            paths.append({"kind": kind, "points": coords})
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
        for member in relation.findall("member"):
            if member.attrib.get("type") != "way" or member.attrib.get("role") != "outer":
                continue
            way = ways.get(member.attrib["ref"])
            if way is None:
                continue
            points = [nodes[nd.attrib["ref"]]["xy"] for nd in way.findall("nd") if nd.attrib["ref"] in nodes]
            if len(points) > 2:
                buildings.append({
                    "id": relation.attrib["id"],
                    "name": properties.get("name", ""),
                    "type": properties["building"],
                    "levels": int(properties.get("building:levels", "3").split(".")[0]),
                    "points": points,
                })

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

    payload = {
        "origin": {"latitude": LAT0, "longitude": LON0},
        "attribution": "© OpenStreetMap contributors · ODbL 1.0",
        "source": "https://www.openstreetmap.org/copyright",
        "buildings": buildings,
        "paths": paths,
        "greens": greens,
        "trees": [node["xy"] for node in nodes.values() if node["tags"].get("natural") == "tree"],
        "entrances": entrances,
        "outdoorRoutes": outdoor_routes,
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"{len(buildings)} buildings, {len(paths)} paths")
    for mode, route in outdoor_routes.items():
        print(mode, route["meters"], "m", len(route["points"]), "points")
        print(mode, "entrance snaps", route["snaps"], "m")


if __name__ == "__main__":
    main()
