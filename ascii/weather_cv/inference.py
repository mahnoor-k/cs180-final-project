"""Model loading and confidence-aware single-crop inference."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

import numpy as np

if __package__:
    from .training_data import WEATHER_CLASSES
else:
    from training_data import WEATHER_CLASSES


def summarize_outputs(class_probabilities, cloud_fraction: float, captured_at: str, now: datetime | None = None) -> dict:
    probabilities = np.asarray(class_probabilities, dtype=np.float64).reshape(-1)
    if probabilities.shape != (len(WEATHER_CLASSES),) or not np.all(np.isfinite(probabilities)):
        raise ValueError("model must return one finite probability per weather class")
    if np.any(probabilities < 0) or not np.isclose(probabilities.sum(), 1.0, atol=1e-3):
        raise ValueError("weather class outputs must be normalized probabilities")
    cloud_fraction = float(cloud_fraction)
    if not np.isfinite(cloud_fraction):
        raise ValueError("cloud-cover output must be finite")
    cloud_fraction = float(np.clip(cloud_fraction, 0, 1))
    index = int(np.argmax(probabilities))
    confidence = float(probabilities[index])
    stamp = datetime.fromisoformat(captured_at.replace("Z", "+00:00"))
    now = now or datetime.now(timezone.utc)
    age_minutes = max(0.0, (now - stamp).total_seconds() / 60)
    return {
        "status": "ready",
        "label": WEATHER_CLASSES[index],
        "confidence": confidence,
        "probabilities": {name: float(probabilities[i]) for i, name in enumerate(WEATHER_CLASSES)},
        "cloud_cover": cloud_fraction,
        "age_minutes": round(age_minutes, 1),
        "scene_eligible": confidence >= 0.40 and age_minutes <= 30,
        "label_note": "CNN trained with weak hourly Open-Meteo labels; not independent ground truth.",
    }


def predict_crop(model_path: Path, crop: np.ndarray, captured_at: str, now: datetime | None = None) -> dict:
    import tensorflow as tf

    model = tf.keras.models.load_model(model_path, compile=False)
    inputs = np.asarray(crop, dtype=np.float32)
    if inputs.shape == (64, 64):
        inputs = inputs[..., np.newaxis]
    if inputs.shape != (64, 64, 1):
        raise ValueError(f"expected one 64x64 IR crop, got {inputs.shape}")
    outputs = model.predict(inputs[np.newaxis, ...], verbose=0)
    if isinstance(outputs, dict):
        class_probabilities = outputs["weather_class"][0]
        cloud_fraction = outputs["cloud_cover"][0, 0]
    else:
        raise ValueError("loaded model is missing named weather_class/cloud_cover outputs")
    return summarize_outputs(class_probabilities, cloud_fraction, captured_at, now)
