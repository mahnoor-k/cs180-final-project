from __future__ import annotations

from datetime import datetime, timezone
import io
import unittest

import h5py
import numpy as np

from goes import (
    S3RangeFile,
    combine_channels,
    crop_abi_channel,
    false_color_preview,
    geostationary_fixed_grid,
    latest_paired_keys,
    parse_scan_time,
    recent_paired_keys,
)


class FakeS3:
    def __init__(self, data: bytes):
        self.data = data
        self.ranges = []

    def head_object(self, **kwargs):
        return {"ContentLength": len(self.data)}

    def get_object(self, **kwargs):
        start, end = map(int, kwargs["Range"][6:].split("-"))
        self.ranges.append((start, end))
        return {"Body": io.BytesIO(self.data[start : end + 1])}


class FakeListingS3:
    def __init__(self, keys):
        self.keys = keys

    def list_objects_v2(self, **kwargs):
        return {"Contents": [{"Key": key} for key in self.keys if key.startswith(kwargs["Prefix"])]}


class GoesVisionTests(unittest.TestCase):
    def projection(self):
        attrs = {
            "perspective_point_height": [35786023.0],
            "semi_major_axis": [6378137.0],
            "semi_minor_axis": [6356752.31414],
            "longitude_of_projection_origin": [-137.0],
        }
        return attrs

    def test_berkeley_fixed_grid_matches_goes_conus_crop(self):
        x, y = geostationary_fixed_grid(37.8715, -122.2730, self.projection())
        self.assertAlmostEqual(x, 0.03435, delta=0.0001)
        self.assertAlmostEqual(y, 0.10400, delta=0.0001)

    def test_scan_timestamp_includes_tenth_second(self):
        parsed = parse_scan_time("OR_ABI-L1b-RadC-M6C02_G18_s20263400641191_e20263400643564_c20263400643582.nc")
        self.assertEqual(parsed, datetime(2026, 12, 6, 6, 41, 19, 100000, tzinfo=timezone.utc))

    def test_recent_paired_scans_returns_two_scans_newest_first(self):
        prefix = "ABI-L1b-RadC/2026/340/06/"
        keys = []
        for stamp in ("20263400641191", "20263400646191"):
            for channel in ("02", "13"):
                keys.append(f"{prefix}OR_ABI-L1b-RadC-M6C{channel}_G18_s{stamp}_e20263400648564_c20263400648582.nc")
        client = FakeListingS3(keys)
        now = datetime(2026, 12, 6, 6, 50, tzinfo=timezone.utc)
        recent = recent_paired_keys(client, now, count=2)
        self.assertIn("C02", recent[0][0])
        self.assertIn("C13", recent[0][1])
        self.assertEqual(parse_scan_time(recent[0][1]), datetime(2026, 12, 6, 6, 46, 19, 100000, tzinfo=timezone.utc))
        self.assertEqual(latest_paired_keys(client, now), recent[0])

    def test_s3_reader_uses_and_caches_byte_ranges(self):
        client = FakeS3(bytes(range(64)))
        reader = S3RangeFile(client, "bucket", "key", block_size=16)
        reader.seek(7)
        self.assertEqual(reader.read(20), bytes(range(7, 27)))
        self.assertEqual(reader.range_requests, 2)
        self.assertEqual(reader.range_bytes, 32)
        reader.seek(9)
        self.assertEqual(reader.read(3), bytes(range(9, 12)))
        self.assertEqual(reader.range_requests, 2)

    def test_h5py_can_read_a_chunked_file_through_s3_ranges(self):
        buffer = io.BytesIO()
        expected = np.arange(128 * 128, dtype=np.int16).reshape(128, 128)
        with h5py.File(buffer, "w") as netcdf:
            netcdf.create_dataset("Rad", data=expected, chunks=(16, 16), compression="gzip")
        client = FakeS3(buffer.getvalue())
        reader = S3RangeFile(client, "bucket", "key", block_size=4096)
        with h5py.File(reader, "r") as netcdf:
            actual = netcdf["Rad"][24:32, 40:48]
        np.testing.assert_array_equal(actual, expected[24:32, 40:48])
        self.assertGreater(reader.range_requests, 0)

    def test_visible_band_crop_is_calibrated_and_resized(self):
        buffer = io.BytesIO()
        target_x, target_y = geostationary_fixed_grid(37.8715, -122.2730, self.projection())
        with h5py.File(buffer, "w") as netcdf:
            x = netcdf.create_dataset("x", data=np.arange(400, dtype=np.int16) - 200)
            x.attrs["scale_factor"], x.attrs["add_offset"] = 1e-5, target_x
            y = netcdf.create_dataset("y", data=np.arange(400, dtype=np.int16) - 200)
            y.attrs["scale_factor"], y.attrs["add_offset"] = -1e-5, target_y
            projection = netcdf.create_dataset("goes_imager_projection", data=0)
            for name, value in self.projection().items():
                projection.attrs[name] = value
            rad = netcdf.create_dataset("Rad", data=np.full((400, 400), 100, dtype=np.int16), chunks=(32, 32))
            rad.attrs["_FillValue"] = 4095
            rad.attrs["scale_factor"], rad.attrs["add_offset"] = 0.01, 0.0
            netcdf.create_dataset("band_id", data=2)
            netcdf.create_dataset("kappa0", data=0.5)
            patch, info = crop_abi_channel(netcdf, width_km=2.0, output_size=8)
        self.assertEqual(patch.shape, (8, 8))
        self.assertTrue(np.allclose(patch, 0.5))
        self.assertEqual(info["channel"], 2)
        self.assertEqual(info["valid_fraction"], 1.0)

    def test_ir_band_converts_radiance_to_normalized_temperature(self):
        buffer = io.BytesIO()
        target_x, target_y = geostationary_fixed_grid(37.8715, -122.2730, self.projection())
        with h5py.File(buffer, "w") as netcdf:
            x = netcdf.create_dataset("x", data=np.arange(400, dtype=np.int16) - 200)
            x.attrs["scale_factor"], x.attrs["add_offset"] = 1e-5, target_x
            y = netcdf.create_dataset("y", data=np.arange(400, dtype=np.int16) - 200)
            y.attrs["scale_factor"], y.attrs["add_offset"] = -1e-5, target_y
            projection = netcdf.create_dataset("goes_imager_projection", data=0)
            for name, value in self.projection().items():
                projection.attrs[name] = value
            rad = netcdf.create_dataset("Rad", data=np.full((400, 400), 100, dtype=np.int16), chunks=(32, 32))
            rad.attrs["_FillValue"] = 4095
            rad.attrs["scale_factor"], rad.attrs["add_offset"] = 0.01, 0.0
            netcdf.create_dataset("band_id", data=13)
            for name, value in (("planck_fk1", 1.0), ("planck_fk2", 300.0), ("planck_bc1", 0.0), ("planck_bc2", 1.0)):
                netcdf.create_dataset(name, data=value)
            patch, info = crop_abi_channel(netcdf, width_km=2.0, output_size=8)
        self.assertEqual(patch.shape, (8, 8))
        self.assertTrue(np.all((patch >= 0) & (patch <= 1)))
        self.assertEqual(info["channel"], 13)
        self.assertEqual(info["units"], "brightness_temperature_kelvin")

    def test_model_tensor_and_false_color_preview(self):
        visible = np.full((8, 8), 0.25, dtype=np.float32)
        infrared = np.linspace(0.35, 0.85, 64, dtype=np.float32).reshape(8, 8)
        tensor = combine_channels(visible, infrared)
        self.assertEqual(tensor.shape, (8, 8, 2))
        preview = false_color_preview(tensor, 32)
        self.assertEqual(preview.size, (32, 32))
        self.assertGreater(np.asarray(preview).std(), 0)
        with self.assertRaises(ValueError):
            combine_channels(visible, np.full((7, 8), 0.5, dtype=np.float32))


if __name__ == "__main__":
    unittest.main()
