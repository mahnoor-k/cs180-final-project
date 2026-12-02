"""Experimental color/shape CV baseline for one cropped floor-plan image.

The Berkeley Math Tournament diagrams use teal classrooms and purple auditoriums.
This detects those regions from pixels and reads small numeric labels with local
font templates. It does not infer corridors, doors, scale, or a route graph.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont


PALETTE = {"classroom": (138, 193, 191), "auditorium": (155, 164, 220)}
TEMPLATE_SIZE = (20, 28)


def normalized(mask: np.ndarray) -> np.ndarray:
    ys, xs = np.where(mask > 0)
    if not len(xs):
        return np.zeros((TEMPLATE_SIZE[1], TEMPLATE_SIZE[0]), dtype=np.uint8)
    clipped = mask[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]
    return cv2.resize(clipped, TEMPLATE_SIZE, interpolation=cv2.INTER_AREA) > 80


def digit_templates() -> dict[str, list[np.ndarray]]:
    fonts = [Path("C:/Windows/Fonts/arial.ttf"), Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")]
    templates: dict[str, list[np.ndarray]] = {str(n): [] for n in range(10)}
    for font_path in fonts:
        if not font_path.exists():
            continue
        for size in (14, 15, 16, 17, 18, 19):
            font = ImageFont.truetype(str(font_path), size)
            for digit in templates:
                image = Image.new("L", (36, 36), 255)
                ImageDraw.Draw(image).text((7, 3), digit, font=font, fill=0)
                templates[digit].append(normalized((np.asarray(image) < 145).astype(np.uint8) * 255))
    if not templates["0"]:
        raise RuntimeError("No Arial or DejaVu Sans font available for digit templates")
    return templates


def recognize_digits(image: np.ndarray, box: tuple[int, int, int, int], templates: dict[str, list[np.ndarray]]) -> tuple[str | None, float]:
    x, y, width, height = box
    inset = max(2, min(5, round(min(width, height) * 0.10)))
    gray = cv2.cvtColor(image[y + inset : y + height - inset, x + inset : x + width - inset], cv2.COLOR_BGR2GRAY)
    ink = (gray < 145).astype(np.uint8) * 255
    contours, _ = cv2.findContours(ink, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    glyphs = []
    for contour in contours:
        gx, gy, gw, gh = cv2.boundingRect(contour)
        if 4 <= gw <= 22 and 7 <= gh <= 27 and cv2.contourArea(contour) >= 3:
            glyphs.append((gx, gy, gw, gh))
    glyphs.sort(key=lambda glyph: glyph[0])
    if not 2 <= len(glyphs) <= 4:
        return None, 0.0
    label, scores = "", []
    for gx, gy, gw, gh in glyphs:
        observed = normalized(ink[max(0, gy - 1) : gy + gh + 1, max(0, gx - 1) : gx + gw + 1])
        matches = []
        for digit, variants in templates.items():
            similarity = max(float(np.mean(observed == template)) for template in variants)
            matches.append((similarity, digit))
        score, digit = max(matches)
        label += digit
        scores.append(score)
    return label, round(float(np.mean(scores)), 3)


def extract(image: np.ndarray, crop: tuple[int, int, int, int], tolerance: int = 24) -> list[dict]:
    left, top, width, height = crop
    region = image[top : top + height, left : left + width]
    rgb = cv2.cvtColor(region, cv2.COLOR_BGR2RGB).astype(np.int16)
    templates = digit_templates()
    rooms = []
    for kind, color in PALETTE.items():
        distance = np.max(np.abs(rgb - np.asarray(color)), axis=2)
        mask = (distance <= tolerance).astype(np.uint8) * 255
        mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for contour in contours:
            x, y, w, h = cv2.boundingRect(contour)
            if w < 26 or h < 20 or cv2.contourArea(contour) < 500:
                continue
            contour = cv2.approxPolyDP(contour, 1.5, True).reshape(-1, 2)
            box = (x + left, y + top, w, h)
            label, confidence = recognize_digits(image, box, templates)
            rooms.append({
                "kind": kind,
                "number_guess": label,
                "verified_number": None,
                "label_similarity": confidence,
                "bbox_px": list(box),
                "polygon_px": [[int(px + left), int(py + top)] for px, py in contour],
            })
    return sorted(rooms, key=lambda room: (room["bbox_px"][1], room["bbox_px"][0]))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image", type=Path, help="Rendered PNG or JPG floor-plan page")
    parser.add_argument("--crop", required=True, help="One floor's x,y,width,height in image pixels")
    parser.add_argument("--json", type=Path, required=True, help="Output for detected geometry")
    parser.add_argument("--overlay", type=Path, required=True, help="Output for visual review")
    args = parser.parse_args()
    image = cv2.imread(str(args.image))
    if image is None:
        parser.error(f"Cannot read {args.image}")
    crop = tuple(map(int, args.crop.split(",")))
    if len(crop) != 4:
        parser.error("--crop must be x,y,width,height")
    x, y, w, h = crop
    if x < 0 or y < 0 or w <= 0 or h <= 0 or x + w > image.shape[1] or y + h > image.shape[0]:
        parser.error("--crop must fit inside the image")
    rooms = extract(image, crop)
    payload = {"method": "BMT palette segmentation + font-template OCR", "image_size_px": [image.shape[1], image.shape[0]], "crop_px": list(crop), "rooms": rooms}
    args.json.parent.mkdir(parents=True, exist_ok=True)
    args.json.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    overlay = image.copy()
    cv2.rectangle(overlay, (x, y), (x + w, y + h), (92, 74, 20), 2)
    for room in rooms:
        color = (35, 127, 248) if room["kind"] == "classroom" else (229, 82, 163)
        points = np.asarray(room["polygon_px"], dtype=np.int32).reshape(-1, 1, 2)
        cv2.polylines(overlay, [points], True, color, 3)
        rx, ry, _, _ = room["bbox_px"]
        cv2.putText(overlay, f'{room["number_guess"] or "?"} {room["label_similarity"]:.2f}', (rx, max(20, ry - 7)), cv2.FONT_HERSHEY_SIMPLEX, 0.42, color, 1, cv2.LINE_AA)
    args.overlay.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(args.overlay), overlay)
    print(f'{len(rooms)} rooms: ' + ', '.join(f'{room["number_guess"] or "?"} ({room["label_similarity"]:.2f})' for room in rooms))


if __name__ == "__main__":
    main()
