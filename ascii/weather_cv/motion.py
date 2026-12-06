"""Estimate short-interval cloud displacement from consecutive IR crops."""

from __future__ import annotations

from datetime import datetime
import math

import numpy as np


COMPASS_8 = ("north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest")


def estimate_cloud_motion(
    previous: np.ndarray,
    current: np.ndarray,
    previous_time: datetime,
    current_time: datetime,
    patch_width_km: float = 32.0,
    max_shift_pixels: int = 16,
    minimum_peak_ratio: float = 1.2,
) -> dict:
    """Track IR texture between scans; report motion only if the peak is distinct.

    GOES crop rows increase toward the south and columns increase toward the east.
    Speed is an approximate regional cloud-top motion, not a surface wind reading.
    """
    before = np.asarray(previous, dtype=np.float64)
    after = np.asarray(current, dtype=np.float64)
    if before.shape != after.shape or before.ndim != 2:
        raise ValueError("consecutive satellite crops must be equal-sized 2D arrays")
    if before.shape[0] < 8 or before.shape[1] < 8:
        raise ValueError("satellite crops must be at least 8x8")
    interval_seconds = (current_time - previous_time).total_seconds()
    if interval_seconds <= 0:
        raise ValueError("current scan time must be after previous scan time")
    interval_minutes = interval_seconds / 60
    if interval_minutes > 30:
        return {"status": "stale_pair", "interval_minutes": round(interval_minutes, 1)}

    a = before - np.mean(before)
    b = after - np.mean(after)
    if np.std(a) < 1e-5 or np.std(b) < 1e-5:
        return {"status": "low_texture", "interval_minutes": round(interval_minutes, 1)}
    window = np.outer(np.hanning(before.shape[0]), np.hanning(before.shape[1]))
    spectrum_a = np.fft.fft2(a * window)
    spectrum_b = np.fft.fft2(b * window)
    cross_power = spectrum_b * np.conj(spectrum_a)
    magnitude = np.abs(cross_power)
    cross_power /= np.maximum(magnitude, 1e-12)
    correlation = np.abs(np.fft.fftshift(np.fft.ifft2(cross_power)))

    center_y, center_x = np.array(correlation.shape) // 2
    y_grid, x_grid = np.ogrid[:correlation.shape[0], :correlation.shape[1]]
    allowed = (np.abs(y_grid - center_y) <= max_shift_pixels) & (np.abs(x_grid - center_x) <= max_shift_pixels)
    candidates = np.where(allowed, correlation, -np.inf)
    peak_y, peak_x = np.unravel_index(int(np.argmax(candidates)), candidates.shape)
    peak = float(correlation[peak_y, peak_x])
    without_peak = candidates.copy()
    without_peak[max(0, peak_y - 1):peak_y + 2, max(0, peak_x - 1):peak_x + 2] = -np.inf
    second_peak = float(np.max(without_peak))
    peak_ratio = peak / max(second_peak, 1e-12)

    # Parabolic interpolation around the peak gives a smoother speed estimate.
    def subpixel(index: int, axis: int) -> float:
        if axis == 0:
            before_value = correlation[(index - 1) % correlation.shape[0], peak_x]
            center_value = correlation[index, peak_x]
            after_value = correlation[(index + 1) % correlation.shape[0], peak_x]
        else:
            before_value = correlation[peak_y, (index - 1) % correlation.shape[1]]
            center_value = correlation[peak_y, index]
            after_value = correlation[peak_y, (index + 1) % correlation.shape[1]]
        denominator = before_value - 2 * center_value + after_value
        return float(0.5 * (before_value - after_value) / denominator) if abs(denominator) > 1e-12 else 0.0

    shift_y = float(peak_y - center_y) + subpixel(peak_y, 0)
    shift_x = float(peak_x - center_x) + subpixel(peak_x, 1)
    if peak_ratio < minimum_peak_ratio or (abs(shift_x) < 0.35 and abs(shift_y) < 0.35):
        # Broad, uniform cloud decks can overwhelm phase correlation. Track the
        # coldest cloud-top mass at two thresholds and accept only a consistent
        # centroid shift; this is explicitly marked as a lower-quality estimate.
        combined_thresholds = np.quantile(np.concatenate((before.ravel(), after.ravel())), [0.12, 0.20])
        y_grid, x_grid = np.mgrid[:before.shape[0], :before.shape[1]]
        centroid_shifts = []
        for threshold in combined_thresholds:
            centroids = []
            for field in (before, after):
                weights = np.where(field <= threshold, threshold - field + 1e-6, 0.0)
                total = float(weights.sum())
                if total <= 1e-8:
                    break
                centroids.append((float((weights * x_grid).sum() / total), float((weights * y_grid).sum() / total)))
            if len(centroids) == 2:
                centroid_shifts.append((centroids[1][0] - centroids[0][0], centroids[1][1] - centroids[0][1]))
        if len(centroid_shifts) == 2:
            first, second = (np.asarray(vector) for vector in centroid_shifts)
            magnitudes = [float(np.linalg.norm(first)), float(np.linalg.norm(second))]
            cosine = float(np.dot(first, second) / max(magnitudes[0] * magnitudes[1], 1e-12))
            if min(magnitudes) >= 0.35 and cosine >= 0.65 and max(magnitudes) <= max_shift_pixels:
                shift_x, shift_y = np.median(np.stack(centroid_shifts), axis=0).tolist()
                phase_quality = "low"
                method = "cold-cloud centroid"
            else:
                return {
                    "status": "uncertain",
                    "interval_minutes": round(interval_minutes, 1),
                    "peak_ratio": round(peak_ratio, 3),
                }
        else:
            return {
                "status": "uncertain",
                "interval_minutes": round(interval_minutes, 1),
                "peak_ratio": round(peak_ratio, 3),
            }
    else:
        phase_quality = "moderate"
        method = "GOES C13 phase correlation"

    pixel_km = patch_width_km / before.shape[1]
    east_km = shift_x * pixel_km
    north_km = -shift_y * pixel_km
    distance_km = math.hypot(east_km, north_km)
    speed_kmh = distance_km / (interval_seconds / 3600)
    bearing = math.degrees(math.atan2(east_km, north_km)) % 360
    direction = COMPASS_8[int((bearing + 22.5) // 45) % 8]
    return {
        "status": "ready",
        "direction": direction,
        "bearing_degrees": round(bearing, 1),
        "speed_kmh": round(speed_kmh, 1),
        "displacement_km": round(distance_km, 2),
        "interval_minutes": round(interval_minutes, 1),
        "peak_ratio": round(peak_ratio, 3),
        "quality": phase_quality,
        "method": method,
    }
