from __future__ import annotations

from io import BytesIO

import numpy as np
import streamlit as st
from PIL import Image, ImageDraw, ImageFont, ImageOps

from matcher import WEIGHTS, face_crop, normalized_weights, pil_to_rgb, rank_buildings


def match_poster(face: np.ndarray, building: np.ndarray, building_name: str, score: float) -> bytes:
    """Create a downloadable, shareable face-to-facade match card."""
    width, height = 960, 1200
    poster = Image.new("RGB", (width, height))
    draw = ImageDraw.Draw(poster)
    for y in range(height):
        t = y / height
        draw.line((0, y, width, y), fill=(int(18 + 24 * t), int(20 + 19 * t), int(25 + 10 * t)))

    font_big = ImageFont.load_default(size=58)
    font_mid = ImageFont.load_default(size=34)
    font_small = ImageFont.load_default(size=22)
    draw.text((64, 58), "YOUR ARCHITECTURE TWIN", font=font_small, fill=(238, 178, 112))
    draw.text((64, 104), "Face to Facade", font=font_big, fill=(250, 246, 239))

    face_img = Image.fromarray(face)
    building_img = Image.fromarray(building)
    face_panel = ImageOps.fit(face_img, (400, 600), method=Image.Resampling.LANCZOS)
    building_panel = ImageOps.fit(building_img, (400, 600), method=Image.Resampling.LANCZOS)
    panel = Image.new("RGB", (800, 600))
    panel.paste(face_panel, (0, 0))
    panel.paste(building_panel, (400, 0))
    poster.paste(panel, (80, 225))

    draw = ImageDraw.Draw(poster)
    draw.rectangle((80, 225, 880, 825), outline=(238, 178, 112), width=4)
    draw.line((480, 225, 480, 825), fill=(250, 246, 239), width=3)
    draw.text((98, 840), "YOU", font=font_small, fill=(190, 183, 174))
    draw.text((500, 840), building_name[:30], font=font_mid, fill=(250, 246, 239))
    draw.text((64, 940), f"THE VIBE MATCH: {score:.0%}", font=font_mid, fill=(238, 178, 112))
    draw.text((64, 1010), "Shared color. Similar structure. Same energy.", font=font_small, fill=(214, 208, 199))
    draw.text((64, 1115), "A playful visual comparison — not facial recognition.", font=font_small, fill=(150, 145, 139))
    output = BytesIO()
    poster.save(output, format="PNG")
    return output.getvalue()


st.set_page_config(page_title="Face to Facade", page_icon="🏛️", layout="wide")
st.markdown("""
<style>
.eyebrow{letter-spacing:.18em;color:#e3a96f;font-size:.72rem;font-weight:700}
div[data-testid="stMetric"]{background:#191919;padding:1rem 1.2rem;border:1px solid #34312e;border-radius:14px}
</style>
<div class="eyebrow">A PLAYFUL COMPUTER VISION EXPERIMENT</div>
""", unsafe_allow_html=True)
st.title("Find your architecture twin.")
st.caption("One selfie. A gallery of buildings. Which facade shares your visual vibe?")

with st.sidebar:
    st.header("Your images")
    camera_selfie = st.camera_input("Take a selfie")
    uploaded_selfie = st.file_uploader("Or upload a selfie", type=["jpg", "jpeg", "png", "webp"], key="selfie")
    building_files = st.file_uploader(
        "Building / facade gallery", type=["jpg", "jpeg", "png", "webp"], accept_multiple_files=True,
    )
    with st.expander("Tune the visual match"):
        st.caption("Choose which visual cues matter most. Weights are normalized automatically.")
        selected_weights = {
            "color": st.slider("Color palette", 0, 100, 35, 5),
            "texture": st.slider("Texture", 0, 100, 35, 5),
            "symmetry": st.slider("Symmetry", 0, 100, 12, 5),
            "edge density": st.slider("Edge detail", 0, 100, 12, 5),
            "shape": st.slider("Image proportions", 0, 100, 6, 5),
        }
    st.info("Photos are processed in this local session and are not written to disk.")

selfie_file = camera_selfie or uploaded_selfie
if not selfie_file or not building_files:
    st.markdown("### The reveal\nTake or upload a front-facing selfie, then add at least two building photos. We’ll find your closest facade match and make a shareable poster.")
    st.markdown("For a smooth presentation, preload a gallery of 8–12 visually distinct facades before starting.")
    st.stop()

try:
    selfie = ImageOps.exif_transpose(Image.open(selfie_file)).convert("RGB")
    face = face_crop(pil_to_rgb(selfie))
except (ValueError, OSError) as exc:
    st.error(str(exc))
    st.stop()

buildings = []
for uploaded in building_files:
    try:
        image = ImageOps.exif_transpose(Image.open(uploaded)).convert("RGB")
        buildings.append((uploaded.name, pil_to_rgb(image)))
    except (ValueError, OSError):
        st.warning(f"Could not read {uploaded.name}; skipped it.")

if len(buildings) < 2:
    st.warning("Please upload at least two readable building photos.")
    st.stop()

weights = normalized_weights(selected_weights)
if not any(selected_weights.values()):
    st.sidebar.info("All cue weights are zero, so the balanced default is being used.")
ranked = rank_buildings(face, buildings, weights)
top = ranked[0]
score = top["scores"]["overall"]

left, right = st.columns([1, 1.25], gap="large")
with left:
    st.subheader("The match reveal")
    morph = st.slider("Scrub face ↔ facade", min_value=0, max_value=100, value=50, help="Blend your face crop into the top-matching facade.")
    blended = Image.blend(
        ImageOps.fit(Image.fromarray(face), (640, 640)),
        ImageOps.fit(Image.fromarray(top["image"]), (640, 640)),
        morph / 100,
    )
    st.image(blended, caption=f"{morph}% facade · {100 - morph}% you", width="stretch")
with right:
    st.subheader("Your architecture twin")
    st.image(top["image"], caption=top["name"], width="stretch")
    st.metric("Vibe match", f"{score:.0%}", help="Relative to the building photos in this gallery; this is not a probability.")
    shared = sorted(((name, value) for name, value in top["scores"].items() if name != "overall"), key=lambda item: item[1], reverse=True)
    st.write("**Why these two?** The strongest shared visual cues are " + " and ".join(f"{name} ({value:.0%})" for name, value in shared[:2]) + ".")

st.subheader("Your poster")
poster = match_poster(face, top["image"], top["name"], score)
st.image(poster, width="stretch")
st.download_button("Download your Architecture Twin poster", poster, file_name="architecture-twin.png", mime="image/png", type="primary")

with st.expander("How the computer vision works"):
    st.markdown("The app detects the largest face, then compares its color histogram, HOG texture, symmetry, edge density, and aspect ratio with each facade. The score is a playful visual analogy, not identity recognition.")

st.subheader("Other close matches")
cols = st.columns(min(3, max(1, len(ranked) - 1)))
for index, row in enumerate(ranked[1:4]):
    with cols[index % len(cols)]:
        st.image(row["image"], caption=f"{row['name']} · {row['scores']['overall']:.0%}", width="stretch")
