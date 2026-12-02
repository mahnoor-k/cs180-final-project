"""Export a compact Berkeley campus height grid from the USGS 3DEP service.

Requires Pillow and NumPy. The image service returns bare-earth elevation in meters.
The geographic box must match the OSM/NAIP box used by build_campus.py.
"""

import io
import json
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "public/floorprint/data/campus-terrain.json"
SERVICE = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
BBOX = (-122.2685, 37.8665, -122.253, 37.877)
WIDTH, HEIGHT = 256, 220
ORIGIN_METERS = 70


def main():
    parameters = {
        "bbox": ",".join(map(str, BBOX)),
        "bboxSR": 4326,
        "imageSR": 4326,
        "size": f"{WIDTH},{HEIGHT}",
        "format": "tiff",
        "pixelType": "F32",
        "interpolation": "RSP_BilinearInterpolation",
        "f": "json",
    }
    with urlopen(f"{SERVICE}?{urlencode(parameters)}", timeout=60) as response:
        export = json.load(response)
    if "href" not in export:
        raise RuntimeError(f"3DEP export failed: {export}")
    with urlopen(export["href"], timeout=60) as response:
        heights = np.asarray(Image.open(io.BytesIO(response.read())), dtype=np.float32)
    if heights.shape != (HEIGHT, WIDTH) or not np.isfinite(heights).all():
        raise ValueError(f"Unexpected terrain raster: {heights.shape}")
    decimeters = np.rint((heights - ORIGIN_METERS) * 10).astype(np.int16)
    data = {
        "width": WIDTH,
        "height": HEIGHT,
        "originMeters": ORIGIN_METERS,
        "stepMeters": 0.1,
        "source": "USGS 3DEP bare-earth DEM",
        "heights": decimeters.ravel().tolist(),
    }
    OUTPUT.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {OUTPUT} ({OUTPUT.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
