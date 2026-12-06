"""Small-area GOES ABI acquisition and preprocessing for Berkeley."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import io
import math
import re
from typing import Any

import h5py
import numpy as np
from PIL import Image


BERKELEY_LAT = 37.8715
BERKELEY_LON = -122.2730
PATCH_WIDTH_KM = 32.0
OUTPUT_SIZE = 64
SCAN_RE = re.compile(r"_s(\d{14})_e")


def _scalar(value: Any) -> float:
    return float(np.asarray(value).reshape(-1)[0])


def _decode_coord(values: np.ndarray, attrs: Any) -> np.ndarray:
    return values.astype(np.float64) * _scalar(attrs["scale_factor"]) + _scalar(attrs["add_offset"])


def geostationary_fixed_grid(latitude: float, longitude: float, projection: Any) -> tuple[float, float]:
    """Convert latitude/longitude to GOES ABI fixed-grid scan angles (radians)."""
    height = _scalar(projection["perspective_point_height"]) + _scalar(projection["semi_major_axis"])
    major = _scalar(projection["semi_major_axis"])
    minor = _scalar(projection["semi_minor_axis"])
    lon0 = math.radians(_scalar(projection["longitude_of_projection_origin"]))
    lat = math.radians(latitude)
    lon = math.radians(longitude)
    eccentricity_squared = 1.0 - minor * minor / (major * major)
    geocentric_lat = math.atan((minor * minor / (major * major)) * math.tan(lat))
    radius = minor / math.sqrt(1.0 - eccentricity_squared * math.cos(geocentric_lat) ** 2)
    sx = height - radius * math.cos(geocentric_lat) * math.cos(lon - lon0)
    sy = -radius * math.cos(geocentric_lat) * math.sin(lon - lon0)
    sz = radius * math.sin(geocentric_lat)
    x = math.atan2(-sy, sx)
    y = math.atan2(sz, math.hypot(sx, sy))
    return x, y


def parse_scan_time(key: str) -> datetime:
    """Parse the GOES filename scan start, including its tenth-second digit."""
    match = SCAN_RE.search(key)
    if not match:
        raise ValueError(f"GOES object has no scan-start timestamp: {key}")
    stamp = match.group(1)
    base = datetime.strptime(stamp[:13], "%Y%j%H%M%S").replace(tzinfo=timezone.utc)
    return base + timedelta(milliseconds=int(stamp[13]) * 100)


def _resize_channel(channel: np.ndarray, size: int = OUTPUT_SIZE) -> np.ndarray:
    safe = np.nan_to_num(channel, nan=0.0, posinf=0.0, neginf=0.0)
    image = Image.fromarray(safe.astype(np.float32), mode="F")
    image = image.resize((size, size), Image.Resampling.BILINEAR)
    return np.asarray(image, dtype=np.float32)


def crop_abi_channel(
    netcdf: h5py.File,
    latitude: float = BERKELEY_LAT,
    longitude: float = BERKELEY_LON,
    width_km: float = PATCH_WIDTH_KM,
    output_size: int = OUTPUT_SIZE,
) -> tuple[np.ndarray, dict[str, Any]]:
    """Read and calibrate one ABI radiance crop, retaining a fixed ground footprint."""
    x = _decode_coord(netcdf["x"][:], netcdf["x"].attrs)
    y = _decode_coord(netcdf["y"][:], netcdf["y"].attrs)
    projection = netcdf["goes_imager_projection"].attrs
    target_x, target_y = geostationary_fixed_grid(latitude, longitude, projection)
    center_x = int(np.argmin(np.abs(x - target_x)))
    center_y = int(np.argmin(np.abs(y - target_y)))
    half_angle = (width_km * 500.0) / (
        _scalar(projection["perspective_point_height"]) + _scalar(projection["semi_major_axis"])
    )
    half_x = max(1, int(round(half_angle / abs(float(x[1] - x[0])))))
    half_y = max(1, int(round(half_angle / abs(float(y[1] - y[0])))))
    start_x, end_x = center_x - half_x, center_x + half_x
    start_y, end_y = center_y - half_y, center_y + half_y
    if start_x < 0 or start_y < 0 or end_x > len(x) or end_y > len(y):
        raise ValueError("Berkeley crop falls outside this GOES image")

    dataset = netcdf["Rad"]
    raw = dataset[start_y:end_y, start_x:end_x].astype(np.float32)
    invalid = raw == _scalar(dataset.attrs.get("_FillValue", 4095))
    radiance = raw * _scalar(dataset.attrs["scale_factor"]) + _scalar(dataset.attrs["add_offset"])
    channel = int(_scalar(netcdf["band_id"][()]))
    if channel in (1, 2, 3, 4, 5, 6):
        reflectance = radiance * _scalar(netcdf["kappa0"][()])
        normalized = np.clip(reflectance, 0.0, 1.0)
        resolution_km = float(channel in (1, 2, 3)) * 0.5 + float(channel in (4, 5, 6)) * 1.0
        units = "reflectance"
    else:
        fk1, fk2 = _scalar(netcdf["planck_fk1"][()]), _scalar(netcdf["planck_fk2"][()])
        bc1, bc2 = _scalar(netcdf["planck_bc1"][()]), _scalar(netcdf["planck_bc2"][()])
        positive = np.maximum(radiance, 1e-6)
        temperature = (fk2 / np.log1p(fk1 / positive) - bc1) / bc2
        normalized = np.clip((temperature - 180.0) / 140.0, 0.0, 1.0)
        resolution_km = 2.0
        units = "brightness_temperature_kelvin"
    normalized[invalid] = np.nan
    resized = _resize_channel(normalized, output_size)
    metadata = {
        "channel": channel,
        "units": units,
        "resolution_km": resolution_km,
        "crop_shape": [int(raw.shape[0]), int(raw.shape[1])],
        "center_pixel": [center_x, center_y],
        "valid_fraction": float(np.mean(~invalid)),
    }
    return resized, metadata


class S3RangeFile:
    """Seekable, block-cached S3 object reader for reading only HDF5 crop chunks."""

    def __init__(self, client: Any, bucket: str, key: str, block_size: int = 1 << 20):
        self.client, self.bucket, self.key = client, bucket, key
        self.size = int(client.head_object(Bucket=bucket, Key=key)["ContentLength"])
        self.block_size = block_size
        self.position = 0
        self._cache: dict[int, bytes] = {}
        self.range_bytes = 0
        self.range_requests = 0

    def readable(self) -> bool:
        return True

    def seekable(self) -> bool:
        return True

    def tell(self) -> int:
        return self.position

    def seek(self, offset: int, whence: int = io.SEEK_SET) -> int:
        if whence == io.SEEK_SET:
            position = offset
        elif whence == io.SEEK_CUR:
            position = self.position + offset
        elif whence == io.SEEK_END:
            position = self.size + offset
        else:
            raise ValueError("invalid whence")
        if position < 0:
            raise ValueError("negative seek position")
        self.position = position
        return position

    def read(self, size: int = -1) -> bytes:
        if size is None or size < 0:
            size = self.size - self.position
        end = min(self.size, self.position + size)
        output = bytearray()
        while self.position < end:
            block_start = self.position // self.block_size * self.block_size
            if block_start not in self._cache:
                block_end = min(self.size, block_start + self.block_size) - 1
                response = self.client.get_object(
                    Bucket=self.bucket,
                    Key=self.key,
                    Range=f"bytes={block_start}-{block_end}",
                )
                block = response["Body"].read()
                self._cache[block_start] = block
                self.range_requests += 1
                self.range_bytes += len(block)
            block = self._cache[block_start]
            offset = self.position - block_start
            count = min(end - self.position, len(block) - offset)
            output.extend(block[offset : offset + count])
            self.position += count
        return bytes(output)


def recent_paired_keys(
    client: Any,
    now: datetime | None = None,
    count: int = 2,
    lookback_hours: int = 6,
) -> list[tuple[str, str]]:
    """Find recent common C02/C13 scans, newest first, for display and motion."""
    if count < 1:
        raise ValueError("count must be positive")
    now = now or datetime.now(timezone.utc)
    bucket = "noaa-goes18"
    channel_keys: dict[int, dict[str, datetime]] = {2: {}, 13: {}}
    for offset in range(lookback_hours + 1):
        hour = (now.replace(minute=0, second=0, microsecond=0) - timedelta(hours=offset))
        prefix = f"ABI-L1b-RadC/{hour.year}/{hour.timetuple().tm_yday:03d}/{hour.hour:02d}/"
        response = client.list_objects_v2(Bucket=bucket, Prefix=prefix)
        for item in response.get("Contents", []):
            key = item["Key"]
            match = re.search(r"RadC-M6C(02|13)_G18_", key)
            if not match:
                continue
            channel = int(match.group(1))
            scan_time = parse_scan_time(key)
            if scan_time <= now:
                channel_keys[channel][key] = scan_time
        visible_by_time = {stamp: key for key, stamp in channel_keys[2].items()}
        infrared_by_time = {stamp: key for key, stamp in channel_keys[13].items()}
        common = sorted(visible_by_time.keys() & infrared_by_time.keys(), reverse=True)
        if len(common) >= count:
            return [(visible_by_time[stamp], infrared_by_time[stamp]) for stamp in common[:count]]
    visible_by_time = {stamp: key for key, stamp in channel_keys[2].items()}
    infrared_by_time = {stamp: key for key, stamp in channel_keys[13].items()}
    common = sorted(visible_by_time.keys() & infrared_by_time.keys(), reverse=True)
    if common:
        return [(visible_by_time[stamp], infrared_by_time[stamp]) for stamp in common[:count]]
    raise RuntimeError(f"No paired GOES C02/C13 scans found in the last {lookback_hours} hours")


def latest_paired_keys(client: Any, now: datetime | None = None, lookback_hours: int = 6) -> tuple[str, str]:
    """Find the latest scan with both visible red (C02) and thermal IR (C13)."""
    return recent_paired_keys(client, now=now, count=1, lookback_hours=lookback_hours)[0]


def read_s3_patch(
    client: Any,
    bucket: str,
    key: str,
    latitude: float = BERKELEY_LAT,
    longitude: float = BERKELEY_LON,
    width_km: float = PATCH_WIDTH_KM,
    output_size: int = OUTPUT_SIZE,
) -> tuple[np.ndarray, dict[str, Any], dict[str, int]]:
    source = S3RangeFile(client, bucket, key)
    with h5py.File(source, "r") as netcdf:
        patch, metadata = crop_abi_channel(netcdf, latitude, longitude, width_km, output_size)
        captured_at = netcdf.attrs.get("time_coverage_start", b"")
        if isinstance(captured_at, bytes):
            captured_at = captured_at.decode("ascii")
        metadata["captured_at"] = str(captured_at)
    return patch, metadata, {"source_bytes": source.size, "range_bytes": source.range_bytes, "range_requests": source.range_requests}


def combine_channels(visible: np.ndarray, infrared: np.ndarray) -> np.ndarray:
    if visible.shape != infrared.shape or visible.ndim != 2:
        raise ValueError("visible and infrared crops must be equal-sized 2D arrays")
    return np.stack((visible, infrared), axis=-1).astype(np.float32)


def false_color_preview(image: np.ndarray, output_size: int = 256) -> Image.Image:
    if image.ndim != 3 or image.shape[-1] != 2:
        raise ValueError("expected an HxWx2 visible/infrared image")
    visible = np.nan_to_num(image[..., 0], nan=0.0)
    infrared = np.nan_to_num(image[..., 1], nan=1.0)
    # Local percentile stretch makes cloud structure visible during nighttime,
    # when the visible red band is nearly black across the whole patch.
    low, high = np.percentile(infrared, [5, 95])
    if high > low + 1e-5:
        infrared = np.clip((infrared - low) / (high - low), 0, 1)
    cold_cloud = 1.0 - infrared
    red = np.clip(0.06 + 0.62 * cold_cloud + 0.12 * visible, 0, 1)
    green = np.clip(0.10 + 0.72 * cold_cloud + 0.35 * visible, 0, 1)
    blue = np.clip(0.18 + 0.82 * cold_cloud + 0.65 * visible, 0, 1)
    rgb = np.stack((red, green, blue), axis=-1)
    image_out = Image.fromarray((rgb * 255).astype(np.uint8), mode="RGB")
    return image_out.resize((output_size, output_size), Image.Resampling.NEAREST)
