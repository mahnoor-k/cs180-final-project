"""Refresh the bundled USGS NAIP campus aerial image at native-like resolution."""

import json
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "public/floorprint/data/campus-aerial.jpg"
SERVICE = "https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage"
BBOX = (-122.2685, 37.8665, -122.253, 37.877)


def main():
    parameters = {
        "bbox": ",".join(map(str, BBOX)),
        "bboxSR": 4326,
        "imageSR": 4326,
        "size": "4000,3433",
        "format": "jpg",
        "compressionQuality": 90,
        "f": "json",
    }
    with urlopen(f"{SERVICE}?{urlencode(parameters)}", timeout=90) as response:
        export = json.load(response)
    if "href" not in export:
        raise RuntimeError(f"NAIP export failed: {export}")
    with urlopen(export["href"], timeout=90) as response:
        image = response.read()
    if not image.startswith(b"\xff\xd8"):
        raise ValueError("NAIP did not return a JPEG image")
    OUTPUT.write_bytes(image)
    print(f"Wrote {OUTPUT} ({len(image):,} bytes, {export['width']} × {export['height']} pixels)")


if __name__ == "__main__":
    main()
