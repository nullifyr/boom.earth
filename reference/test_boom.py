"""Shared synthetic observations evaluated by the independent Rust implementation."""

import unittest

import numpy as np
from boom import detect, direct, example, fit, solve
from layered import predict


class ReferenceTests(unittest.TestCase):
    def test_shared_pressure_case(self):
        result = solve(**example())
        self.assertEqual(result["preferred"], "track")
        self.assertIsNotNone(result["local_sd"])
        # Captured from the private implementation on the same generated, non-observational traces.
        t = [
            83.20235033,
            76.14231106,
            110.14230311,
            91.39237294,
            123.54239799,
            118.01233894,
            128.94219070,
            143.67225844,
        ]
        y = [
            83.20240795,
            76.14053162,
            110.14565888,
            91.39222075,
            123.53950248,
            118.01281513,
            128.94490755,
            143.67047697,
        ]
        np.testing.assert_allclose(result["onsets"], t, rtol=0, atol=0.02)
        np.testing.assert_allclose(result["duration"], 0.25, rtol=0, atol=0.03)
        self.assertLess(np.median(abs(np.array(result["predictions"]) - y)), 0.05)
        for a, b, limit in zip(
            result["params"],
            [59.997328, 1.499945, 2.999436, 10.500102, 74.992234],
            [1.0, 0.02, 0.5, 0.5, 0.05],
            strict=True,
        ):
            self.assertLess(abs(a - b), limit)

    def test_alternatives(self):
        sites = example()["sites"]
        d = np.linalg.norm(sites[:, :2] - [1.0, 4.0], axis=1)
        for speed, label in [(0.32, "point"), (5.8, "seismic")]:
            self.assertEqual(fit(sites, 40.0 + d / speed, np.eye(8))["preferred"], label)

    def test_layered_wind_and_elevation(self):
        sites = example()["sites"]
        sites[:, 2] = np.linspace(0.1, 1.7, len(sites))
        params = [np.pi / 3, 1.5, 3, 10.5, 75]
        profile = np.tile([0.32, 0.0, 0.0], (38, 1))
        np.testing.assert_allclose(predict(sites, params, profile), direct(sites, params), atol=1e-6, rtol=0)
        profile[:, 1] = np.linspace(0.008, -0.015, len(profile))
        profile[:, 0] = np.linspace(0.34, 0.29, len(profile))
        times = predict(sites, params, profile)
        self.assertGreater(np.max(abs(times - direct(sites, params))), 0.1)
        result = fit(sites, times, np.eye(8), profile=profile)
        np.testing.assert_allclose(result["predictions"], times, atol=0.01, rtol=0)

    def test_pressure_input_checks(self):
        self.assertEqual(detect(np.zeros(5000), 100), [])
        with self.assertRaises(ValueError):
            detect([np.nan] * 1000, 100)
        with self.assertRaises(ValueError):
            fit(np.zeros((4, 3)), np.zeros(4), np.eye(4))

    def test_known_time_translation(self):
        sites = example()["sites"]
        t = direct(sites, [1.0, 1.5, 3.0, 10.5, 75.0])
        shifted = fit(sites, t + 3600, np.eye(len(t)))
        np.testing.assert_allclose(shifted["predictions"], t + 3600, atol=0.01, rtol=0)


if __name__ == "__main__":
    unittest.main()
