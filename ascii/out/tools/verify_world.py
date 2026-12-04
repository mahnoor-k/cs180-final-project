"""Check geography, traversability and every stored character tile."""

from build_world import DATA, ROOT, W, H, WEST, SOUTH
from scipy.ndimage import label
import json
import zipfile
import numpy as np


def run():
    geo = json.loads((DATA / "world.json").read_text())
    tiles = visible = cells = 0
    for archive in ("campus.glyphs", "north.glyphs", "east.glyphs"):
        with zipfile.ZipFile(DATA / archive) as z:
            from bake import CELL, TW, TH

            for f in z.infolist():
                a = np.frombuffer(z.read(f), dtype=CELL)
                assert len(a) == TW * TH, f.filename
                valid = a["depth"] != -32768
                ch = a["ch"][valid]
                assert np.all((ch >= 32) & (ch <= 126)), f.filename
                cells += len(a)
                visible += valid.sum()
            tiles += len(z.infolist())
    blocked = np.unpackbits(
        np.fromfile(DATA / "collision.bin", "B"), bitorder="little"
    ).reshape(H * 2, W * 2)
    blocked[:26] = blocked[-26:] = blocked[:, :26] = blocked[:, -26:] = 1
    from PIL import Image

    ground = np.asarray(Image.open(DATA / "ground.png"))[:, :, 0]
    assert np.all(blocked[ground == 14]), "campus perimeter leaks"
    assert "Main Stacks" not in {b["name"] for b in geo["buildings"]}
    assert any(
        b.get("upper") for b in geo["buildings"] if b["name"] == "Bauer Wurster Hall"
    )
    components, _ = label(blocked == 0)

    def component(x, y):
        return components[int((y - SOUTH) * 2), int((x - WEST) * 2)]

    arrivals = [
        (12, 75),
        (21, 103),
        (172, 28),
        (113, -66),
        (-155, -189),
        (48, -213),
        (72, -124),
        (-344, 266),
        (59, -277),
    ]
    cids = [component(x, y) for x, y in arrivals]
    assert len(set(cids)) == 1 and cids[0] != 0
    tower = next(b for b in geo["buildings"] if b["style"] == "tower")
    doe = next(b for b in geo["buildings"] if b["style"] == "doe")
    assert abs(tower["height"] - 93.6) < 0.01 and component(*tower["center"]) == 0
    assert (
        abs(tower["center"][0] - 190.53) < 0.2 and abs(tower["center"][1] - 6.67) < 0.2
    )
    assert (
        geo["gate"][1]
        < doe["center"][1]
        < sum(q[1] for q in geo["glade"]) / len(geo["glade"])
    )
    bb = next(d for d in geo["decks"] if d["width"] == 18.8)
    a, b = np.array(bb["path"])
    u = np.linspace(0.03, 0.97, 90)
    for t in u:
        p = a * (1 - t) + b * t
        assert component(*p[:2]) == cids[0], p
    from campus_sites import GATEWAY_AXIS

    for a, b in zip(GATEWAY_AXIS, GATEWAY_AXIS[1:]):
        for t in np.linspace(0, 1, 101):
            pos = np.array(a) * (1 - t) + np.array(b) * t
            assert component(*pos) == cids[0], pos
    from shapely.geometry import LineString
    from shapely.ops import unary_union

    streams = unary_union([LineString(p) for p in geo["creeks"]])
    creek_decks = [
        LineString([p[:2] for p in d["path"]])
        for d in geo["decks"]
        if not d.get("raised")
    ]
    creek_decks = [line for line in creek_decks if line.intersects(streams)]
    covered = [LineString(p) for p in geo["passagePaths"]]
    for line in creek_decks + covered:
        for distance in np.linspace(0, line.length, max(2, int(line.length * 4) + 1)):
            point = line.interpolate(distance)
            x, y = point.x, point.y
            if WEST + 14 < x < WEST + W - 14 and SOUTH + 14 < y < SOUTH + H - 14:
                assert component(x, y) != 0, (x, y)
    out = [
        "All character tiles passed ZIP CRC and length checks.",
        f"{tiles:,} tiles; {visible:,} visible cells. All surfaces use printable ASCII.",
        "Exterior land is blocked, the underground stacks are excluded, and Wurster retains its surveyed upper tower.",
        "All nine approaches share one four-connected component in the half-meter collision mask.",
        "The Sather Road bridge and the full Hearst-to-campus Gateway passage are walkable.",
        f"Sampled the centerlines of {len(covered)} mapped covered ways and building passages and {len(creek_decks)} creek crossings inside the playable boundary.",
        "Verified the tower height, projected coordinates, footprint collision and the south-to-north gate/library/glade ordering.",
    ]
    (ROOT / "screenshots").mkdir(exist_ok=True)
    (ROOT / "screenshots" / "world-checks.txt").write_text("\n".join(out) + "\n")
    print("\n".join(out))


if __name__ == "__main__":
    run()
