from __future__ import annotations

import streamlit as st
from PIL import Image, ImageOps

from matcher import face_crop, pil_to_rgb, rank_buildings

st.set_page_config(page_title="Face to Facade", page_icon="🏛️", layout="wide")
st.title("Face to Facade")
st.caption("Which building has your selfie’s visual vibe? Upload a selfie and a few facade photos to find out.")

with st.sidebar:
    st.header("Your images")
    camera_selfie = st.camera_input("Take a selfie")
    uploaded_selfie = st.file_uploader(
        "Or upload a selfie", type=["jpg", "jpeg", "png", "webp"], key="selfie",
    )
    building_files = st.file_uploader(
        "Building / facade photos", type=["jpg", "jpeg", "png", "webp"], accept_multiple_files=True,
    )
    st.info("Images are processed in this local session and are not written to disk.")

if not (camera_selfie or uploaded_selfie) or not building_files:
    st.markdown("### Get started\nTake or upload one clear, front-facing selfie and add at least two building photos in the sidebar.")
    st.markdown("The matcher compares color, texture, symmetry, edge density, and image shape. It is a playful visual similarity score, not facial recognition.")
    st.stop()

try:
    selfie_file = camera_selfie or uploaded_selfie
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

ranked = rank_buildings(face, buildings)
top = ranked[0]
left, right = st.columns(2)
with left:
    st.subheader("Your face crop")
    st.image(face, use_container_width=True)
with right:
    st.subheader("Your building match")
    st.image(top["image"], caption=top["name"], use_container_width=True)
    st.metric("Visual vibe score", f"{top['scores']['overall']:.0%}")
    st.caption("A relative score within the photos you uploaded, not a probability.")

st.subheader("Top matches")
cols = st.columns(min(3, len(ranked)))
for index, row in enumerate(ranked[:3]):
    with cols[index]:
        st.image(row["image"], caption=f"{index + 1}. {row['name']}", use_container_width=True)
        st.progress(row["scores"]["overall"], text=f"Overall: {row['scores']['overall']:.0%}")
        st.write({key.title(): f"{value:.0%}" for key, value in row["scores"].items() if key != "overall"})
