"""Unit tests for weak-label construction and time-aware dataset sampling."""

import unittest

from training_data import (
    chronological_split,
    classify_hour,
    fog_risk,
    label_counts,
    spread_samples,
)


class TrainingDataTests(unittest.TestCase):
    def test_weather_labels_cover_coarse_classes(self):
        self.assertEqual(classify_hour(10, 0, 0), "clear")
        self.assertEqual(classify_hour(45, 0, 3), "partly_cloudy")
        self.assertEqual(classify_hour(90, 0, 3), "overcast")
        self.assertEqual(classify_hour(5, 0.2, 0), "rain")
        self.assertEqual(classify_hour(5, 0, 61), "rain")

    def test_missing_cloud_cover_is_not_silently_labeled(self):
        with self.assertRaises(ValueError):
            classify_hour(None, 0, 0)

    def test_fog_risk_is_kept_as_surface_signal(self):
        self.assertTrue(fog_risk(4000, 90, 3))
        self.assertTrue(fog_risk(None, None, 45))
        self.assertFalse(fog_risk(9000, 70, 3))

    def test_sample_selection_is_spread_and_bounded_per_class(self):
        labels = ["clear"] * 10 + ["rain"] * 3
        selected = spread_samples(labels, max_per_class=4)
        self.assertEqual(len(selected), 7)
        self.assertEqual([i for i in selected if labels[i] == "rain"], [10, 11, 12])
        clear = [i for i in selected if labels[i] == "clear"]
        self.assertEqual(len(clear), 4)
        self.assertTrue(clear[0] < clear[-1])
        self.assertEqual(label_counts(labels), {"clear": 10, "rain": 3})

    def test_chronological_split_keeps_days_disjoint(self):
        dates = ["2026-12-01", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-03"]
        train, test = chronological_split(dates, holdout_days=1)
        self.assertEqual(train, [0, 1, 2])
        self.assertEqual(test, [3, 4])
        self.assertEqual({dates[i] for i in train} & {dates[i] for i in test}, set())

    def test_chronological_split_rejects_too_few_days(self):
        with self.assertRaises(ValueError):
            chronological_split(["2026-12-01"] * 3, holdout_days=1)


if __name__ == "__main__":
    unittest.main()
