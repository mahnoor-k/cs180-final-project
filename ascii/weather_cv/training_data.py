"""Weak weather labels and date-spread sampling for the prototype CNN."""

from __future__ import annotations

from collections import Counter

import numpy as np


WEATHER_CLASSES = ("clear", "partly_cloudy", "overcast", "rain")
RAIN_CODES = {51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99}


def classify_hour(cloud_cover: float | None, precipitation: float | None, weather_code: int | None) -> str:
    """Create a coarse weak label from the hourly weather feed."""
    if cloud_cover is None:
        raise ValueError("cloud_cover is required for a training label")
    if (precipitation is not None and precipitation >= 0.1) or weather_code in RAIN_CODES:
        return "rain"
    if cloud_cover <= 20:
        return "clear"
    if cloud_cover <= 65:
        return "partly_cloudy"
    return "overcast"


def fog_risk(visibility_m: float | None, relative_humidity: float | None, weather_code: int | None) -> bool:
    """Keep fog as a low-confidence station signal, not a CNN class."""
    return weather_code in {45, 48} or (
        visibility_m is not None and visibility_m <= 5000
        and relative_humidity is not None and relative_humidity >= 85
    )


def spread_samples(labels: list[str], max_per_class: int = 24) -> list[int]:
    """Select evenly spaced examples per class to cover different days/times."""
    if max_per_class < 1:
        raise ValueError("max_per_class must be positive")
    selected: set[int] = set()
    for label in sorted(set(labels)):
        indices = np.flatnonzero(np.asarray(labels) == label)
        count = min(len(indices), max_per_class)
        if count:
            selected.update(int(indices[i]) for i in np.linspace(0, len(indices) - 1, count, dtype=int))
    return sorted(selected)


def label_counts(labels: list[str]) -> dict[str, int]:
    return dict(Counter(labels))


def chronological_split(dates: list[str], holdout_days: int = 2) -> tuple[list[int], list[int]]:
    unique_days = sorted(set(dates))
    if holdout_days < 1 or len(unique_days) <= holdout_days:
        raise ValueError("need more unique dates than holdout_days")
    holdout = set(unique_days[-holdout_days:])
    train = [i for i, day in enumerate(dates) if day not in holdout]
    test = [i for i, day in enumerate(dates) if day in holdout]
    if not train or not test:
        raise ValueError("chronological split produced an empty partition")
    return train, test
