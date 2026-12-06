"""Unit tests for GOES/hourly-label alignment and dataset persistence."""

from datetime import datetime, timezone
import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch

import numpy as np

import collect_dataset


class CollectDatasetTests(unittest.TestCase):
    def test_make_training_set_aligns_mocked_scans_to_hourly_labels(self):
        base = int(datetime(2026, 12, 1, tzinfo=timezone.utc).timestamp())
        hourly = {
            "time": [base + hour * 3600 for hour in range(16)],
            "cloud_cover": [10, 45, 90, 10] * 4,
            "precipitation": [0, 0, 0, 0.4] * 4,
            "precipitation_probability": [0] * 16,
            "weather_code": [0, 3, 3, 3] * 4,
            "visibility": [10000] * 16,
            "temperature_2m": [12] * 16,
            "relative_humidity_2m": [70] * 16,
            "dew_point_2m": [7] * 16,
        }
        scan = datetime(2026, 12, 1, tzinfo=timezone.utc)
        with patch.object(collect_dataset, "latest_paired_keys", return_value=("visible-key", "ir-key")), \
             patch.object(collect_dataset, "parse_scan_time", return_value=scan), \
             patch.object(collect_dataset, "read_s3_patch", return_value=(np.ones((64, 64), dtype=np.float32), {"channel": 13}, {"range_bytes": 32})):
            image, labels, clouds, dates, summary = collect_dataset.make_training_set(
                object(), hourly, now=datetime(2026, 12, 2, tzinfo=timezone.utc), progress=lambda _: None
            )
        self.assertEqual(image.shape, (16, 64, 64, 1))
        self.assertEqual(set(labels), {"clear", "partly_cloudy", "overcast", "rain"})
        self.assertEqual(set(summary["class_counts"].values()), {4})
        self.assertEqual(len(dates), 16)
        self.assertTrue(np.allclose(clouds[[0, 4, 8, 12]], 0.1))
        self.assertEqual(summary["sample_count"], 16)

    def test_save_dataset_writes_a_loadable_pair(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "sample.npz"
            arrays = np.zeros((2, 64, 64, 1), dtype=np.float32)
            labels = np.asarray(["clear", "rain"], dtype="U24")
            clouds = np.asarray([0.1, 0.9], dtype=np.float32)
            collect_dataset.save_dataset(path, arrays, labels, clouds, {"sample_count": 2})
            with np.load(path, allow_pickle=False) as data:
                self.assertEqual(data["images"].shape, arrays.shape)
                self.assertEqual(data["labels"].tolist(), labels.tolist())
            self.assertEqual(collect_dataset.json.loads(path.with_suffix(".json").read_text())["sample_count"], 2)


if __name__ == "__main__":
    unittest.main()
