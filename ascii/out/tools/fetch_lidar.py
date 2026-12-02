"""Re-fetch a spatially clipped LOD-8 point sample from the two adjoining USGS EPTs."""

from build_world import SOURCE, WEST, SOUTH, W, H, LAT, LON, MX, MY
import math
import json
import urllib.request
import io
import hashlib
import time
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import laspy

R = 6378137


def merc(lon, lat):
    return R * math.radians(lon), R * math.asinh(math.tan(math.radians(lat)))


def readurl(url):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                return r.read()
        except OSError:
            if attempt == 2:
                raise
            time.sleep(1 + attempt)


def run():
    west, south = merc(LON + (WEST - 2) / MX, LAT + (SOUTH - 2) / MY)
    east, north = merc(LON + (WEST + W + 2) / MX, LAT + (SOUTH + H + 2) / MY)
    keys = []
    for unit in (2, 3):
        root = f"https://s3-us-west-2.amazonaws.com/usgs-lidar-public/CA_AlamedaCo_{unit}_2021/"
        meta = json.loads(readurl(root + "ept.json"))
        bounds = meta["bounds"]
        hierarchy = json.loads(readurl(root + "ept-hierarchy/0-0-0-0.json"))
        for key in sorted(hierarchy):
            d, i, j, k = map(int, key.split("-"))
            if d > 8:
                continue
            size = (bounds[3] - bounds[0]) / 2**d
            x = bounds[0] + i * size
            y = bounds[1] + j * size
            z = bounds[2] + k * size
            if (
                x + size < west
                or x > east
                or y + size < south
                or y > north
                or z + size < 35
                or z > 340
            ):
                continue
            keys.append(root + "ept-data/" + key + ".laz")

    def one(url):
        data = readurl(url)
        pts = laspy.read(io.BytesIO(data))
        x = np.asarray(pts.x)
        y = np.asarray(pts.y)
        z = np.asarray(pts.z)
        ok = (
            (x >= west)
            & (x <= east)
            & (y >= south)
            & (y <= north)
            & (z > 35)
            & (z < 340)
        )
        dx = (np.rad2deg(x[ok] / R) - LON) * MX
        dy = (np.rad2deg(np.arctan(np.sinh(y[ok] / R))) - LAT) * MY
        # Centimetre east, north and elevation; ASPRS class and return number.
        a = np.stack(
            [
                np.rint(dx * 100),
                np.rint(dy * 100),
                np.rint(z[ok] * 100),
                np.asarray(pts.classification)[ok],
                np.asarray(pts.return_number)[ok],
            ],
            axis=1,
        ).astype("<i4")
        return a, dict(
            url=url, sha256=hashlib.sha256(data).hexdigest(), local_samples=len(a)
        )

    with ThreadPoolExecutor(6) as pool:
        pairs = list(pool.map(one, keys))
    data = np.concatenate([p[0] for p in pairs])
    np.savez_compressed(SOURCE / "alameda-samples.npz", points=data)
    (SOURCE / "lidar-manifest.json").write_text(
        json.dumps([p[1] for p in pairs], indent=2)
    )
    print(
        "EPT nodes",
        len(keys),
        "local points",
        len(data),
        "classes",
        np.unique(data[:, 3], return_counts=True),
    )


if __name__ == "__main__":
    run()
