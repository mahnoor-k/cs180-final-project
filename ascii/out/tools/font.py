"""Bake the printable ASCII font atlas once, independently of the display or DPI."""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import gaussian_filter
import numpy as np

out = Path(__file__).resolve().parents[1] / "data"
font = ImageFont.truetype(str(out / "source" / "IBMPlexMono-Medium.ttf"), 36)
atlas = np.zeros((128, 8, 5), "B")
for c in range(32, 127):
    img = Image.new("L", (22, 36))
    d = ImageDraw.Draw(img)
    d.text((0, -2), chr(c), font=font, fill=255, stroke_width=0)
    alpha = np.array(img.resize((5, 8), Image.Resampling.LANCZOS)) / 255
    stroke = np.clip(alpha**0.66 * 1.32, 0, 1)
    # Bleed from neighbouring impressions softens pinstripe gaps at walking scale.
    halo = gaussian_filter(stroke, 1.65, mode="wrap")
    if c > 32:
        # A second diffused impression keeps adjacent strokes legible at skyline zoom.
        diffuse = gaussian_filter(stroke, 2.0, mode="wrap") / max(0.01, stroke.mean())
        atlas[c] = np.clip(
            (stroke * 0.56 + diffuse * 0.25 + (1 - stroke) * halo * 0.23) * 255, 0, 255
        ).astype("B")
atlas.tofile(out / "font.bin")

# The Explorer and taskbar icon is a miniature printed Campanile.
icon = Image.new("RGBA", (128, 128))
ImageDraw.Draw(icon).rounded_rectangle((1, 1, 126, 126), radius=19, fill="#14231f")
tower = ["^", "/A\\", "/AAA\\", "=====", "H H H", "=O=O=", "IxxI", "IxxI", "IxxI", "IxxI", "IxxI", "[====]"]
icon_font = ImageFont.truetype(str(out / "source" / "IBMPlexMono-Medium.ttf"), 13)
pen = ImageDraw.Draw(icon)
for row, text in enumerate(tower):
    pen.text((64, 10 + row * 9), text, font=icon_font, fill="#e3ca92", anchor="mt")
icon.save(out / "campus.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128)])
