"""Contact-sheet helpers (PIL, no matplotlib layout surprises)."""

from PIL import Image, ImageDraw, ImageFont

BG, INK, INK2, ACCENT = (255, 255, 255), (20, 20, 20), (90, 90, 90), (220, 40, 40)


def font(size):
    for name in ["arial.ttf", "DejaVuSans.ttf", "segoeui.ttf"]:
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def fit_square(img, side, fill=(240, 240, 240)):
    """Letterbox an image into a side x side square (no distortion)."""
    w, h = img.size
    r = side / max(w, h)
    im = img.resize((max(1, round(w * r)), max(1, round(h * r))), Image.LANCZOS)
    out = Image.new("RGB", (side, side), fill)
    out.paste(im, ((side - im.size[0]) // 2, (side - im.size[1]) // 2))
    return out, r, ((side - im.size[0]) // 2, (side - im.size[1]) // 2)


def draw_box(img, box, color=ACCENT, width=3):
    d = ImageDraw.Draw(img)
    x, y, w, h = box
    d.rectangle([x, y, x + w, y + h], outline=color, width=width)
    return img


def tile(cells, ncol, side, caption_lines=2, cap_size=13, pad=8, title=None, title_size=22):
    """cells: list of (PIL image, [caption lines]); images are letterboxed into side x side tiles."""
    f = font(cap_size)
    cap_h = caption_lines * (cap_size + 3) + 4
    nrow = (len(cells) + ncol - 1) // ncol
    top = (title_size + 16) if title else 0
    W = ncol * (side + pad) + pad
    H = top + nrow * (side + cap_h + pad) + pad
    sheet = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(sheet)
    if title:
        d.text((pad, 8), title, fill=INK, font=font(title_size))
    for k, (im, caps) in enumerate(cells):
        r, c = divmod(k, ncol)
        x, y = pad + c * (side + pad), top + pad + r * (side + cap_h + pad)
        if im is not None:
            sheet.paste(fit_square(im, side)[0], (x, y))
        for i, line in enumerate(caps[:caption_lines]):
            d.text((x, y + side + 2 + i * (cap_size + 3)), str(line), fill=INK2 if i else INK, font=f)
    return sheet
