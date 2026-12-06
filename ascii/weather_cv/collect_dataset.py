"""Collect date-stamped GOES IR crops with weak hourly weather labels."""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import tempfile
import time
from urllib.parse import urlencode
from urllib.request import urlopen

import boto3
from botocore import UNSIGNED
from botocore.config import Config
import numpy as np

if __package__:
    from .goes import BERKELEY_LAT, BERKELEY_LON, latest_paired_keys, parse_scan_time, read_s3_patch
    from .training_data import classify_hour, fog_risk, label_counts, spread_samples
else:
    from goes import BERKELEY_LAT, BERKELEY_LON, latest_paired_keys, parse_scan_time, read_s3_patch
    from training_data import classify_hour, fog_risk, label_counts, spread_samples


BUCKET = "noaa-goes18"
HOURLY_FIELDS = (
    "cloud_cover,precipitation,precipitation_probability,weather_code,visibility,"
    "temperature_2m,relative_humidity_2m,dew_point_2m"
)


def fetch_hourly_weather(fetcher=urlopen) -> dict:
    params = urlencode({
        "latitude": BERKELEY_LAT,
        "longitude": BERKELEY_LON,
        "hourly": HOURLY_FIELDS,
        "past_days": 7,
        "forecast_days": 1,
        "timeformat": "unixtime",
        "timezone": "UTC",
    })
    with fetcher(f"https://api.open-meteo.com/v1/forecast?{params}", timeout=30) as response:
        payload = json.load(response)
    hourly = payload.get("hourly")
    if not hourly or not hourly.get("time"):
        raise RuntimeError("Open-Meteo returned no hourly weather labels")
    return hourly


def make_training_set(client, hourly: dict, now: datetime | None = None, max_per_class: int = 24, progress=print):
    now = now or datetime.now(timezone.utc)
    times = hourly["time"]
    rows = []
    for i, timestamp in enumerate(times):
        if timestamp > now.timestamp():
            continue
        values = {key: hourly.get(key, [None] * len(times))[i] for key in (
            "cloud_cover", "precipitation", "precipitation_probability", "weather_code",
            "visibility", "temperature_2m", "relative_humidity_2m", "dew_point_2m",
        )}
        try:
            label = classify_hour(values["cloud_cover"], values["precipitation"], values["weather_code"])
        except ValueError:
            continue
        rows.append({"hour_index": i, "timestamp": int(timestamp), "label": label, **values})
    if len(rows) < 12:
        raise RuntimeError(f"only {len(rows)} non-future labeled hours are available")

    selected = spread_samples([row["label"] for row in rows], max_per_class)
    if len(selected) < 12:
        raise RuntimeError(f"only {len(selected)} samples selected; need at least 12")
    samples, metadata = [], []
    for sample_number, row_index in enumerate(selected, 1):
        row = rows[row_index]
        target = datetime.fromtimestamp(row["timestamp"], timezone.utc) + timedelta(minutes=3)
        key_visible, key_ir = latest_paired_keys(client, target, lookback_hours=2)
        patch, band, transfer = read_s3_patch(client, BUCKET, key_ir)
        samples.append(patch[..., np.newaxis].astype(np.float32))
        record = {
            "time": datetime.fromtimestamp(row["timestamp"], timezone.utc).isoformat().replace("+00:00", "Z"),
            "label": row["label"],
            "cloud_cover": float(row["cloud_cover"]),
            "fog_risk": fog_risk(row["visibility"], row["relative_humidity_2m"], row["weather_code"]),
            "weather_code": int(row["weather_code"]) if row["weather_code"] is not None else None,
            "precipitation_mm": float(row["precipitation"]) if row["precipitation"] is not None else None,
            "visibility_m": float(row["visibility"]) if row["visibility"] is not None else None,
            "relative_humidity": float(row["relative_humidity_2m"]) if row["relative_humidity_2m"] is not None else None,
            "satellite_scan": parse_scan_time(key_ir).isoformat().replace("+00:00", "Z"),
            "satellite_key": key_ir,
            "visible_key_for_matching_scan": key_visible,
            "band": band,
            "transfer": transfer,
        }
        metadata.append(record)
        progress(f"[{sample_number}/{len(selected)}] {record['time']} · {row['label']} · {transfer['range_bytes']:,} bytes")
        # Keep network/archive requests polite. GOES is still sampled at coarse hourly intervals.
        time.sleep(0.05)

    dataset = np.stack(samples)
    labels = np.asarray([item["label"] for item in metadata], dtype="U24")
    clouds = np.asarray([item["cloud_cover"] / 100.0 for item in metadata], dtype=np.float32)
    dates = [item["time"][:10] for item in metadata]
    summary = {
        "source": "NOAA GOES-18 ABI C13 + Open-Meteo hourly model labels",
        "label_note": "Weak labels from the hourly Open-Meteo weather model; these are not independent station observations.",
        "location": {"name": "UC Berkeley", "latitude": BERKELEY_LAT, "longitude": BERKELEY_LON},
        "image_shape": list(dataset.shape[1:]),
        "sample_count": len(metadata),
        "class_counts": label_counts(list(labels)),
        "date_range": [min(dates), max(dates)],
        "fog_risk_examples": sum(bool(item["fog_risk"]) for item in metadata),
        "samples": metadata,
    }
    return dataset, labels, clouds, dates, summary


def save_dataset(path: Path, image: np.ndarray, labels: np.ndarray, clouds: np.ndarray, summary: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    metadata_path = path.with_suffix(".json")
    with tempfile.NamedTemporaryFile(dir=path.parent, suffix=".npz", delete=False) as tmp:
        np.savez_compressed(tmp, images=image, labels=labels, cloud_cover=clouds)
        tmp_path = Path(tmp.name)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, suffix=".json", delete=False) as tmp:
        json.dump(summary, tmp, indent=2)
        tmp.write("\n")
        meta_tmp = Path(tmp.name)
    os.replace(tmp_path, path)
    os.replace(meta_tmp, metadata_path)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parent / "data/goes-weather.npz")
    parser.add_argument("--max-per-class", type=int, default=24)
    args = parser.parse_args(argv)
    client = boto3.client("s3", region_name="us-east-1", config=Config(signature_version=UNSIGNED, connect_timeout=10, read_timeout=45, retries={"max_attempts": 3}))
    try:
        hourly = fetch_hourly_weather()
        image, labels, clouds, _, summary = make_training_set(client, hourly, max_per_class=args.max_per_class)
        save_dataset(args.output, image, labels, clouds, summary)
    except Exception as error:
        parser.exit(1, f"Dataset collection failed ({type(error).__name__}): {error}\n")
    print(json.dumps({key: summary[key] for key in ("sample_count", "class_counts", "date_range", "fog_risk_examples")}, indent=2))
    print(f"Saved {image.shape} dataset to {args.output} and {args.output.with_suffix('.json')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
