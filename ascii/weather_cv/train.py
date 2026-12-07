"""Train and evaluate the compact CNN with a whole-date holdout."""

from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import tempfile

import numpy as np

if __package__:
    from .model import build_model
    from .training_data import WEATHER_CLASSES, chronological_split
else:
    from model import build_model
    from training_data import WEATHER_CLASSES, chronological_split


def macro_f1(actual: np.ndarray, predicted: np.ndarray, class_count: int) -> float:
    scores = []
    for class_id in range(class_count):
        true_positive = int(np.sum((actual == class_id) & (predicted == class_id)))
        false_positive = int(np.sum((actual != class_id) & (predicted == class_id)))
        false_negative = int(np.sum((actual == class_id) & (predicted != class_id)))
        denominator = 2 * true_positive + false_positive + false_negative
        scores.append((2 * true_positive / denominator) if denominator else 0.0)
    return float(np.mean(scores))


def train(dataset_path: Path, model_path: Path, metadata_path: Path, epochs: int = 80, holdout_days: int = 2) -> dict:
    import tensorflow as tf

    tf.keras.utils.set_random_seed(180)
    with np.load(dataset_path, allow_pickle=False) as data:
        images = data["images"].astype(np.float32)
        labels_text = data["labels"].astype(str)
        clouds = data["cloud_cover"].astype(np.float32)
    if images.ndim != 4 or images.shape[1:] != (64, 64, 1):
        raise ValueError(f"expected images shaped (N, 64, 64, 1), got {images.shape}")
    if not (len(images) == len(labels_text) == len(clouds)):
        raise ValueError("images, labels, and cloud-cover targets have different lengths")
    unknown = sorted(set(labels_text) - set(WEATHER_CLASSES))
    if unknown:
        raise ValueError(f"dataset has unknown weather classes: {unknown}")
    dates = [str(row["time"])[:10] for row in json.loads(dataset_path.with_suffix(".json").read_text())["samples"]]
    train_indices, test_indices = chronological_split(dates, holdout_days=holdout_days)
    y = np.asarray([WEATHER_CLASSES.index(label) for label in labels_text], dtype=np.int64)

    model = build_model()
    callbacks = [tf.keras.callbacks.EarlyStopping(monitor="loss", patience=12, restore_best_weights=True)]
    model.fit(
        images[train_indices],
        {"weather_class": y[train_indices], "cloud_cover": clouds[train_indices]},
        epochs=epochs,
        batch_size=min(8, len(train_indices)),
        shuffle=True,
        callbacks=callbacks,
        verbose=2,
    )
    predictions = model.predict(images[test_indices], verbose=0)
    probabilities = predictions["weather_class"]
    predicted = np.argmax(probabilities, axis=1)
    majority = Counter(y[train_indices].tolist()).most_common(1)[0][0]
    cloud_predictions = predictions["cloud_cover"].reshape(-1)
    metrics = {
        "holdout_sample_count": len(test_indices),
        "holdout_dates": sorted(set(dates[i] for i in test_indices)),
        "accuracy": float(np.mean(predicted == y[test_indices])),
        "macro_f1": macro_f1(y[test_indices], predicted, len(WEATHER_CLASSES)),
        "majority_class_baseline_accuracy": float(np.mean(majority == y[test_indices])),
        "cloud_cover_mae": float(np.mean(np.abs(cloud_predictions - clouds[test_indices]))),
        "cloud_cover_mean_baseline_mae": float(np.mean(np.abs(np.mean(clouds[train_indices]) - clouds[test_indices]))),
        "mean_prediction_confidence": float(np.mean(np.max(probabilities, axis=1))),
    }
    metadata = {
        "model": "compact_goes_ir_cnn",
        "input": {"shape": [64, 64, 1], "channel": "GOES-18 ABI C13 brightness temperature normalized to [0,1]"},
        "classes": list(WEATHER_CLASSES),
        "training_samples": len(train_indices),
        "training_class_counts": dict(Counter(labels_text[train_indices].tolist())),
        "dataset": dataset_path.name,
        "label_note": "Weak hourly Open-Meteo model labels, not independent satellite ground truth.",
        "split": "chronological whole-date holdout",
        "metrics": metrics,
        "trained_at": datetime.now(timezone.utc).isoformat(),
    }
    model_path.parent.mkdir(parents=True, exist_ok=True)
    metadata_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=model_path.parent, suffix=".keras", delete=False) as tmp:
        model_tmp = Path(tmp.name)
    meta_tmp = None
    try:
        model.save(model_tmp)
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=metadata_path.parent, suffix=".json", delete=False) as tmp:
            json.dump(metadata, tmp, indent=2)
            tmp.write("\n")
            meta_tmp = Path(tmp.name)
        os.replace(model_tmp, model_path)
        os.replace(meta_tmp, metadata_path)
    finally:
        model_tmp.unlink(missing_ok=True)
        if meta_tmp:
            meta_tmp.unlink(missing_ok=True)
    return metadata


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, default=Path(__file__).resolve().parent / "data/goes-weather.npz")
    parser.add_argument("--model", type=Path, default=Path(__file__).resolve().parents[1] / "browser/dist/data/weather-cv/model.keras")
    parser.add_argument("--metadata", type=Path, default=None)
    parser.add_argument("--epochs", type=int, default=80)
    parser.add_argument("--holdout-days", type=int, default=2)
    args = parser.parse_args(argv)
    metadata_path = args.metadata or args.model.with_suffix(".json")
    try:
        result = train(args.dataset, args.model, metadata_path, args.epochs, args.holdout_days)
    except Exception as error:
        parser.exit(1, f"Training failed ({type(error).__name__}): {error}\n")
    print(json.dumps(result, indent=2))
    print(f"Saved model to {args.model} and metadata to {metadata_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
