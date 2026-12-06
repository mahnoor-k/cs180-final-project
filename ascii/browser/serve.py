"""Launch the static game locally using any available loopback port."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import sys
from threading import Thread
from time import sleep
import webbrowser


def refresh_satellite_forever(project_root: Path, output_dir: Path) -> None:
    """Refresh optional GOES inference without making the static game depend on it."""
    sys.path.insert(0, str(project_root))
    try:
        from weather_cv.acquire import acquire_latest
    except Exception as error:
        print(f"Satellite CV is disabled (install weather_cv/requirements.txt): {error}", flush=True)
        return
    while True:
        try:
            result = acquire_latest(output_dir)
            prediction = result.get("prediction", {})
            print(
                f"Satellite CV refreshed: {prediction.get('status', 'unknown')} · "
                f"{result.get('captured_at', 'no timestamp')}",
                flush=True,
            )
        except Exception as error:
            print(f"Satellite CV refresh failed ({type(error).__name__}): {error}", flush=True)
        sleep(300)

if __name__ == "__main__":
    base = Path(__file__).resolve().parent
    if not (base / "dist/data/world.json").is_file():
        subprocess.run([sys.executable, str(base / "package_assets.py")], check=True)
    Thread(
        target=refresh_satellite_forever,
        args=(base.parent, base / "dist/data/weather-cv"),
        name="goes-weather-cv",
        daemon=True,
    ).start()
    handler = partial(SimpleHTTPRequestHandler, directory=str(Path(__file__).parent / "dist"))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"Berkeley Campus Walks: {url}\nClose this window to stop the local server.")
        webbrowser.open(url)
        server.serve_forever()

