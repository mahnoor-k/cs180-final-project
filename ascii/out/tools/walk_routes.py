"""Walk student routes using the game's keyboard and its half-meter collision grid."""

import heapq
import math
import subprocess
import tempfile
from pathlib import Path
import numpy as np
from scipy.ndimage import distance_transform_edt
from PIL import Image
from build_world import ROOT, DATA, WEST, SOUTH, W, H

ROUTES = [
    (
        "Sproul to Hearst",
        [
            (59, -277),
            (48, -213),
            (43, -195),
            (38, -168),
            (72, -124),
            (113, -66),
            (172, 28),
            (12, 75),
            (21, 103),
            (-339, 189),
            (-340, 204),
            (-342, 236),
            (-344, 269),
        ],
    ),
    (
        "West campus arts and sciences",
        [
            (-137, -296),
            (-155, -198),
            (-154, -151),
            (-92, -50),
            (-79, 17),
            (-245, 81),
            (-167, 162),
            (-25, 128),
            (35, 197),
        ],
    ),
    ("South fork crossing", [(43, -195), (38, -168), (-155, -182), (-155, -198)]),
]


def plan():
    mask = np.unpackbits(
        np.fromfile(DATA / "collision.bin", "B"), bitorder="little"
    ).reshape(H * 2, W * 2)
    margin = distance_transform_edt(mask == 0)[::2, ::2] * 0.5
    mat = np.asarray(Image.open(DATA / "ground.png"))[::2, ::2, 0]
    weight = (
        np.where(np.isin(mat, [2, 3, 4, 9, 10, 11, 12, 13]), 1.0, 5.0)
        + 2.5 / np.maximum(margin, 0.5) ** 2
    )
    # Plan wide turns for the keyboard controller. The game still tests its full capsule on each step.
    weight[margin < 0.90] = np.inf

    def nearest(q):
        x, y = q[0] - WEST, q[1] - SOUTH
        return min(
            (
                (x + i, y + j)
                for i in range(-4, 5)
                for j in range(-4, 5)
                if np.isfinite(weight[y + j, x + i])
            ),
            key=lambda p: math.hypot(p[0] - x, p[1] - y),
        )

    def path(a, b):
        if a == b:
            return [a]
        dist = {a: 0.0}
        prev = {}
        queue = [(0.0, 0.0, a)]
        while queue:
            _, cost, p = heapq.heappop(queue)
            if p == b:
                break
            if cost != dist[p]:
                continue
            for dx, dy in [
                (0, 1),
                (0, -1),
                (1, 0),
                (-1, 0),
                (1, 1),
                (-1, 1),
                (1, -1),
                (-1, -1),
            ]:
                x, y = p[0] + dx, p[1] + dy
                if not (13 < x < W - 13 and 13 < y < H - 13):
                    continue
                if not np.isfinite(weight[p[1], x] + weight[y, p[0]]):
                    continue
                q = (x, y)
                nc = cost + math.hypot(dx, dy) * weight[y, x]
                if nc < dist.get(q, np.inf):
                    dist[q] = nc
                    prev[q] = p
                    heapq.heappush(queue, (nc + math.hypot(x - b[0], y - b[1]), nc, q))
        points = [b]
        while points[-1] != a:
            points.append(prev[points[-1]])
        return points[::-1]

    for name, stops in ROUTES:
        points = []
        anchors = [nearest(q) for q in stops]
        for a, b in zip(anchors, anchors[1:]):
            points.extend(path(a, b)[:-1])
        points.append(anchors[-1])
        yield name, [(x + WEST, y + SOUTH) for x, y in points]


def main():
    with tempfile.TemporaryDirectory(prefix="walk-", dir=ROOT.parent) as tmp:
        report = []
        for i, (name, points) in enumerate(plan()):
            route = Path(tmp) / "route.txt"
            route.write_text("\n".join(f"{x},{y}" for x, y in points))
            result = Path(tmp) / "result.txt"
            subprocess.run(
                [str(ROOT / "CampusWalks.exe"), "--walk", str(route), str(result)],
                check=True,
            )
            shots = sorted(Path(tmp).glob("walk-*.png"))
            sheet = Image.new("RGB", (960, ((len(shots) + 3) // 4) * 150))
            for j, shot in enumerate(shots):
                with Image.open(shot) as frame:
                    sheet.paste(
                        frame.resize((240, 150), Image.Resampling.LANCZOS),
                        ((j % 4) * 240, (j // 4) * 150),
                    )
                shot.unlink()
            sheet.save(ROOT / "screenshots" / f"route-{i + 1}.jpg", quality=90)
            report.append(name + " | " + result.read_text(encoding="utf-8-sig"))
        (ROOT / "screenshots" / "walks.txt").write_text("\n".join(report) + "\n")
        print("\n".join(report))


if __name__ == "__main__":
    main()
