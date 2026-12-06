"""Unit tests for safe display and scene eligibility of model output."""

import unittest
from datetime import datetime, timedelta, timezone

import numpy as np

from inference import summarize_outputs
from train import macro_f1


class InferenceTests(unittest.TestCase):
    def test_prediction_summary_marks_fresh_confident_result_eligible(self):
        now = datetime(2026, 12, 6, 12, tzinfo=timezone.utc)
        prediction = summarize_outputs([0.05, 0.08, 0.77, 0.10], 0.62, "2026-12-06T11:50:00Z", now)
        self.assertEqual(prediction["label"], "overcast")
        self.assertAlmostEqual(prediction["confidence"], 0.77)
        self.assertAlmostEqual(prediction["cloud_cover"], 0.62)
        self.assertTrue(prediction["scene_eligible"])

    def test_stale_or_uncertain_result_is_not_scene_eligible(self):
        now = datetime(2026, 12, 6, 12, tzinfo=timezone.utc)
        old = (now - timedelta(minutes=31)).isoformat().replace("+00:00", "Z")
        self.assertFalse(summarize_outputs([0.1, 0.2, 0.6, 0.1], 0.5, old, now)["scene_eligible"])
        self.assertFalse(summarize_outputs([0.28, 0.24, 0.26, 0.22], 0.5, "2026-12-06T11:59:00Z", now)["scene_eligible"])

    def test_invalid_outputs_are_rejected(self):
        with self.assertRaises(ValueError):
            summarize_outputs([0.8, 0.1, 0.1], 0.5, "2026-12-06T11:59:00Z")
        with self.assertRaises(ValueError):
            summarize_outputs([0.8, -0.1, 0.2, 0.1], 0.5, "2026-12-06T11:59:00Z")

    def test_macro_f1_handles_absent_classes(self):
        self.assertAlmostEqual(macro_f1(np.array([0, 0, 2]), np.array([0, 1, 2]), 4), 5 / 12)


if __name__ == "__main__":
    unittest.main()
