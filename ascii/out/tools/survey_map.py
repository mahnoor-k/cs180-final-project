"""Generate a north-up survey map using the same geometry and DEM as the walk."""

from build_world import DATA, W, H, WEST, SOUTH
import json
import numpy as np
from PIL import Image, ImageDraw


def run():
    world = json.loads((DATA / "world.json").read_text())
    s = 1.4
    ground = np.asarray(
        Image.open(DATA / "ground.png").resize((W, H), Image.Resampling.NEAREST)
    )[:, :, 0]
    colors = np.array(
        [
            [34, 49, 45],
            [43, 62, 49],
            [69, 78, 65],
            [85, 86, 70],
            [84, 86, 72],
            [71, 121, 125],
            [32, 57, 47],
            [49, 69, 57],
            [58, 76, 53],
            [97, 102, 84],
            [73, 78, 61],
            [121, 95, 79],
            [148, 144, 125],
            [150, 113, 83],
            [24, 35, 30],
        ],
        "B",
    )
    dem = np.fromfile(DATA / "terrain.bin", "<f4").reshape(H, W)
    rgb = colors[ground].astype(float)
    hill = np.gradient(dem)[1]
    rgb += np.clip(hill, -0.6, 0.6)[:, :, None] * 15
    band = np.mod(dem, 5) < 0.17
    rgb[band] += [8, 9, 7]
    rgb[ground == 14] = [24, 35, 30]
    img = Image.fromarray(rgb[::-1].clip(0, 255).astype("B")).resize(
        (int(W * s), int(H * s)), Image.Resampling.BILINEAR
    )
    d = ImageDraw.Draw(img)

    def xy(p):
        return ((p[0] - WEST) * s, (SOUTH + H - p[1]) * s)

    for x, y, h, k in world["trees"]:
        u, v = xy((x, y))
        r = h * 0.23 * s
        d.ellipse((u - r, v - r, u + r, v + r), fill=(45, 66, 54), outline=(50, 72, 58))
    for b in world["buildings"]:
        for i, r in enumerate(b["rings"]):
            p = [xy(a) for a in r]
            d.polygon(p, fill=(83, 89, 78) if i == 0 else (44, 54, 47))
            d.line(p, fill=(120, 120, 99), width=1)
    img.save(DATA / "map.png", optimize=True)


if __name__ == "__main__":
    run()
