"""Capture two seconds at each landmark through the desktop game's draw routine."""

from pathlib import Path
import tempfile
from concurrent.futures import ThreadPoolExecutor
import subprocess
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
NAMES = [
    "doe",
    "glade",
    "campanile",
    "south-hall",
    "creek",
    "sather-gate",
    "wheeler",
    "gateway",
    "sproul",
]


def main():
    dest = ROOT / "screenshots" / "motion"
    dest.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=ROOT.parent, prefix="motion-") as temp:
        subprocess.run([str(ROOT / "CampusWalks.exe"), "--motion", temp], check=True)
        subprocess.run(
            [str(ROOT / "CampusWalks.exe"), "--facade-motion", temp], check=True
        )
        sequences = [(str(i), name) for i, name in enumerate(NAMES)]
        sequences += [
            (name, name)
            for name in (
                "haas",
                "vlsb",
                "undergraduate",
                "moffitt",
                "giannini",
                "wellman",
                "starr",
                "mccone",
                "bancroft",
                "dwinelle",
                "gateway-south",
                "wheeler-steps",
                "lawn-walk",
            )
        ]

        def encode(pair):
            prefix, name = pair
            frames = []
            for p in sorted(Path(temp).glob(f"{prefix}-*.png")):
                with Image.open(p) as im:
                    frames.append(im.convert("RGB"))
            assert len(frames) == 16 and frames[0].tobytes() != frames[-1].tobytes(), (
                name
            )
            frames[0].save(
                dest / (name + ".webp"),
                save_all=True,
                append_images=frames[1:],
                duration=125,
                loop=0,
                quality=85,
                method=3,
            )

        with ThreadPoolExecutor(max_workers=3) as encoders:
            list(encoders.map(encode, sequences))

    views = [
        ("haas", "Haas Pavilion"),
        ("vlsb", "Valley Life Sciences Building"),
        ("undergraduate", "Undergraduate Academic Building"),
        ("moffitt", "Moffitt Library"),
        ("giannini", "Giannini Hall"),
        ("wellman", "Wellman Hall"),
        ("starr", "C.V. Starr East Asian Library"),
        ("mccone", "McCone Hall"),
        ("bancroft", "Bancroft Library"),
        ("dwinelle", "Dwinelle Hall"),
        ("gateway-south", "The Gateway, south passage"),
        ("glade", "Memorial Glade and Doe Library"),
    ]
    sheet = Image.new("RGB", (1200, 4 * 277), (23, 32, 30))
    pen = ImageDraw.Draw(sheet)
    label = ImageFont.truetype(str(ROOT / "data/source/IBMPlexMono-Medium.ttf"), 15)
    for i, (file, name) in enumerate(views):
        with Image.open(dest / (file + ".webp")) as clip:
            tile = clip.convert("RGB").resize((400, 250), Image.Resampling.LANCZOS)
        x = i % 3 * 400
        y = i // 3 * 277
        sheet.paste(tile, (x, y))
        pen.text((x + 8, y + 253), name, font=label, fill=(228, 223, 200))
    sheet.save(ROOT / "screenshots/facades.jpg", quality=92)


if __name__ == "__main__":
    main()
