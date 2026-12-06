"""Unit test that normal app startup bootstraps missing CV dependencies."""

from pathlib import Path
import sys
import tempfile
import unittest
from threading import Event
from unittest.mock import patch


ASCII_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ASCII_ROOT / "browser"))
import serve


class LauncherTests(unittest.TestCase):
    def test_missing_cv_packages_trigger_project_local_setup(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            runtime = root / ".weather-cv-venv" / "bin" / "python"
            calls = []
            stop_event = Event()

            def fake_run(command, **kwargs):
                calls.append(command)
                if command[1:3] == ["-m", "venv"]:
                    runtime.parent.mkdir(parents=True, exist_ok=True)
                    runtime.touch()
                    return type("Completed", (), {"returncode": 0})()
                if "pip" in command:
                    stop_event.set()
                    return type("Completed", (), {"returncode": 0})()
                return type("Completed", (), {"returncode": 1})()

            with patch.object(serve, "missing_cv_modules", return_value=["tensorflow"]), \
                 patch.object(serve, "venv_python", return_value=runtime), \
                 patch.object(serve.subprocess, "run", side_effect=fake_run):
                serve.refresh_satellite_forever(root, root / "dist/data/weather-cv", stop_event)

            self.assertEqual(len(calls), 3)
            self.assertIn("venv", calls[0])
            self.assertIn("install", calls[2])
            self.assertIn(str(root / "weather_cv/requirements.txt"), calls[2])


if __name__ == "__main__":
    unittest.main()
