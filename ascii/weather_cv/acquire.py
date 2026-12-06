"""Fetch the latest paired GOES-West image crop around Berkeley."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import tempfile

import boto3
from botocore import UNSIGNED
from botocore.config import Config
import numpy as np

if __package__:
    from .goes import (
        BERKELEY_LAT,
        BERKELEY_LON,
        PATCH_WIDTH_KM,
        combine_channels,
        false_color_preview,
        recent_paired_keys,
        parse_scan_time,
        read_s3_patch,
    )
    from .inference import predict_crop
    from .motion import estimate_cloud_motion
else:
    from goes import (
        BERKELEY_LAT,
        BERKELEY_LON,
        PATCH_WIDTH_KM,
        combine_channels,
        false_color_preview,
        recent_paired_keys,
        parse_scan_time,
        read_s3_patch,
    )
    from inference import predict_crop
    from motion import estimate_cloud_motion


BUCKET = "noaa-goes18"


def create_s3_client():
    return boto3.client(
        "s3",
        region_name="us-east-1",
        config=Config(signature_version=UNSIGNED, connect_timeout=10, read_timeout=45, retries={"max_attempts": 3}),
    )


def acquire_latest(output_dir: Path, client=None, now: datetime | None = None) -> dict:
    client = client or create_s3_client()
    now = now or datetime.now(timezone.utc)
    paired_scans = recent_paired_keys(client, now, count=6)
    key_visible, key_ir = paired_scans[0]
    visible, visible_info, visible_transfer = read_s3_patch(client, BUCKET, key_visible)
    infrared, infrared_info, infrared_transfer = read_s3_patch(client, BUCKET, key_ir)
    motion = {"status": "unavailable", "reason": "a previous paired scan was not found"}
    motion_transfer = {"current": None, "previous": None}
    if len(paired_scans) > 1:
        _, previous_key_ir = paired_scans[-1]
        try:
            previous_ir, _, motion_transfer["previous"] = read_s3_patch(
                client, BUCKET, previous_key_ir, width_km=512.0
            )
            current_motion_ir, _, motion_transfer["current"] = read_s3_patch(
                client, BUCKET, key_ir, width_km=512.0
            )
            motion = estimate_cloud_motion(
                previous_ir,
                current_motion_ir,
                parse_scan_time(previous_key_ir),
                parse_scan_time(key_ir),
                patch_width_km=512.0,
            )
            motion.update({
                "field_width_km": 512,
                "start_scan": parse_scan_time(previous_key_ir).isoformat().replace("+00:00", "Z"),
                "end_scan": parse_scan_time(key_ir).isoformat().replace("+00:00", "Z"),
            })
        except Exception as error:
            motion = {"status": "unavailable", "reason": f"{type(error).__name__}: {error}"}
    image = combine_channels(visible, infrared)
    output_dir.mkdir(parents=True, exist_ok=True)
    preview = false_color_preview(image)
    model_path = output_dir / "model.keras"
    if model_path.is_file():
        try:
            prediction = predict_crop(model_path, image[..., 1:2], visible_info["captured_at"], now)
        except Exception as error:
            prediction = {"status": "inference_error", "label": None, "confidence": None, "cloud_cover": None, "detail": str(error)}
    else:
        prediction = {"status": "model_missing", "label": None, "confidence": None, "cloud_cover": None}

    metadata = {
        "available": True,
        "source": "NOAA GOES-West ABI, platform GOES-18",
        "provider": "NOAA Open Data on AWS (anonymous access)",
        "captured_at": visible_info["captured_at"],
        "scan_start": parse_scan_time(key_visible).isoformat().replace("+00:00", "Z"),
        "fetched_at": now.isoformat().replace("+00:00", "Z"),
        "location": {"name": "UC Berkeley", "latitude": BERKELEY_LAT, "longitude": BERKELEY_LON},
        "patch_width_km": PATCH_WIDTH_KM,
        "image_size": [int(image.shape[1]), int(image.shape[0])],
        "display": "false-color preview (visible reflectance + infrared cloud temperature)",
        "channels": {"visible": visible_info, "infrared": infrared_info},
        "prediction": prediction,
        "motion": motion,
        "transfer": {"visible": visible_transfer, "infrared": infrared_transfer, "motion_field": motion_transfer},
        "objects": {"visible": key_visible, "infrared": key_ir},
    }

    _atomic_save_npz(output_dir / "latest.npz", image=image.astype(np.float32))
    _atomic_save_image(output_dir / "latest.png", preview)
    _atomic_save_json(output_dir / "latest.json", metadata)
    return metadata


def _atomic_save_npz(path: Path, **arrays) -> None:
    with tempfile.NamedTemporaryFile(dir=path.parent, suffix=".npz", delete=False) as tmp:
        temp_path = Path(tmp.name)
    try:
        np.savez_compressed(temp_path, **arrays)
        os.replace(temp_path, path)
    finally:
        temp_path.unlink(missing_ok=True)


def _atomic_save_image(path: Path, image) -> None:
    with tempfile.NamedTemporaryFile(dir=path.parent, suffix=".png", delete=False) as tmp:
        temp_path = Path(tmp.name)
    try:
        image.save(temp_path, format="PNG", optimize=True)
        os.replace(temp_path, path)
    finally:
        temp_path.unlink(missing_ok=True)


def _atomic_save_json(path: Path, value: dict) -> None:
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, suffix=".json", delete=False) as tmp:
        temp_path = Path(tmp.name)
        json.dump(value, tmp, indent=2)
        tmp.write("\n")
    try:
        os.replace(temp_path, path)
    finally:
        temp_path.unlink(missing_ok=True)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "browser/dist/data/weather-cv",
        help="where latest.json, latest.png, and latest.npz are written",
    )
    args = parser.parse_args(argv)
    try:
        metadata = acquire_latest(args.output_dir)
    except Exception as error:
        parser.exit(1, f"GOES acquisition failed ({type(error).__name__}): {error}\n")
    visible = metadata["transfer"]["visible"]
    infrared = metadata["transfer"]["infrared"]
    print(
        f"Fetched {metadata['source']} at {metadata['captured_at']} · "
        f"64x64 crop · {visible['range_bytes'] + infrared['range_bytes']:,} bytes ranged "
        f"from {visible['source_bytes'] + infrared['source_bytes']:,} source bytes · "
        f"saved to {args.output_dir}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
