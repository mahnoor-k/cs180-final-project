"""Launch the static game locally using any available loopback port."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
from threading import Event, Thread
import webbrowser


CV_MODULES = ("boto3", "h5py", "numpy", "PIL", "tensorflow")


def missing_cv_modules() -> list[str]:
    return [name for name in CV_MODULES if importlib.util.find_spec(name) is None]


def venv_python(environment: Path) -> Path:
    if os.name == "nt":
        return environment / "Scripts" / "python.exe"
    return environment / "bin" / "python"


def refresh_satellite_forever(project_root: Path, output_dir: Path, stop_event: Event) -> None:
    """Refresh GOES data, bootstrapping an isolated runtime on first launch if needed."""
    sys.path.insert(0, str(project_root))
    try:
        if not missing_cv_modules():
            from weather_cv.service import refresh_forever

            refresh_forever(output_dir, stop_event)
            return

        environment = project_root / ".weather-cv-venv"
        runtime = venv_python(environment)
        if not runtime.is_file():
            print("Setting up the satellite weather model for this project (first launch only)…", flush=True)
            subprocess.run([sys.executable, "-m", "venv", str(environment)], check=True)
        runtime = venv_python(environment)
        probe = subprocess.run(
            [str(runtime), "-c", "import boto3, h5py, numpy, PIL, tensorflow"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
        if probe.returncode:
            print("Installing the satellite model runtime in the project-local environment…", flush=True)
            subprocess.run(
                [str(runtime), "-m", "pip", "install", "-r", str(project_root / "weather_cv/requirements.txt")],
                check=True,
            )
        if stop_event.is_set():
            return
        environment_vars = os.environ.copy()
        existing_path = environment_vars.get("PYTHONPATH", "")
        environment_vars["PYTHONPATH"] = os.pathsep.join(filter(None, (str(project_root), existing_path)))
        worker = subprocess.Popen(
            [str(runtime), "-m", "weather_cv.service", "--output-dir", str(output_dir)],
            cwd=project_root,
            env=environment_vars,
        )
        while worker.poll() is None and not stop_event.wait(1):
            pass
        if worker.poll() is None:
            worker.terminate()
            try:
                worker.wait(timeout=5)
            except subprocess.TimeoutExpired:
                worker.kill()
    except Exception as error:
        print(f"Satellite CV setup failed; the campus game will continue ({type(error).__name__}): {error}", flush=True)

if __name__ == "__main__":
    base = Path(__file__).resolve().parent
    manifest = base / "dist/data/world.json"
    native = base.parent / "out"
    inputs = [base / "package_assets.py", native / "src/Campus.cs"]
    inputs.extend(native / "data" / name for name in
                  ("world.json","terrain.bin","collision.bin","font.bin","north.glyphs","east.glyphs","campus.glyphs"))
    if not manifest.is_file() or any(source.stat().st_mtime_ns > manifest.stat().st_mtime_ns for source in inputs):
        subprocess.run([sys.executable, str(base / "package_assets.py")], check=True)
    stop_cv = Event()
    Thread(
        target=refresh_satellite_forever,
        args=(base.parent, base / "dist/data/weather-cv", stop_cv),
        name="goes-weather-cv",
        daemon=True,
    ).start()
    handler = partial(SimpleHTTPRequestHandler, directory=str(Path(__file__).parent / "dist"))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"Berkeley Campus Walks: {url}\nClose this window to stop the local server.")
        webbrowser.open(url)
        try:
            server.serve_forever()
        finally:
            stop_cv.set()

