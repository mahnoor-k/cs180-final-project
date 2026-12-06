"""Synthetic tests for regional cloud-motion estimation."""

import unittest
from datetime import datetime, timedelta, timezone

import numpy as np

from motion import estimate_cloud_motion


class CloudMotionTests(unittest.TestCase):
    def setUp(self):
        self.previous_time = datetime(2026, 12, 6, 6, 40, tzinfo=timezone.utc)
        self.image = np.random.default_rng(180).normal(size=(64, 64))

    def test_phase_correlation_recovers_direction_and_speed(self):
        current = np.roll(self.image, shift=(-2, 3), axis=(0, 1))
        result = estimate_cloud_motion(self.image, current, self.previous_time, self.previous_time + timedelta(minutes=5))
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["direction"], "northeast")
        self.assertAlmostEqual(result["speed_kmh"], 21.6, delta=2.0)
        self.assertEqual(result["interval_minutes"], 5.0)

    def test_identical_frames_do_not_claim_motion(self):
        result = estimate_cloud_motion(self.image, self.image.copy(), self.previous_time, self.previous_time + timedelta(minutes=5))
        self.assertEqual(result["status"], "uncertain")

    def test_broad_cloud_deck_uses_marked_low_confidence_centroid_fallback(self):
        y, x = np.mgrid[:64, :64]
        clouds = 0.8 - 0.25 * np.exp(-((x - 24) ** 2 + (y - 31) ** 2) / 100)
        clouds -= 0.18 * np.exp(-((x - 45) ** 2 + (y - 18) ** 2) / 70)
        shifted = np.roll(clouds, (1, 2), axis=(0, 1))
        result = estimate_cloud_motion(
            clouds,
            shifted,
            self.previous_time,
            self.previous_time + timedelta(minutes=20),
            patch_width_km=512,
            minimum_peak_ratio=100,
        )
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["method"], "cold-cloud centroid")
        self.assertEqual(result["quality"], "low")
        self.assertEqual(result["direction"], "southeast")

    def test_stale_scan_pair_is_rejected(self):
        result = estimate_cloud_motion(self.image, self.image, self.previous_time, self.previous_time + timedelta(minutes=31))
        self.assertEqual(result["status"], "stale_pair")

    def test_bad_shapes_and_time_order_are_rejected(self):
        with self.assertRaises(ValueError):
            estimate_cloud_motion(self.image, self.image[:32], self.previous_time, self.previous_time + timedelta(minutes=5))
        with self.assertRaises(ValueError):
            estimate_cloud_motion(self.image, self.image, self.previous_time, self.previous_time)


if __name__ == "__main__":
    unittest.main()
