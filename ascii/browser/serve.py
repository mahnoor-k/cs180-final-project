"""Launch the static game locally using any available loopback port."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import sys
import webbrowser

if __name__ == "__main__":
    base = Path(__file__).resolve().parent
    if not (base / "dist/data/world.json").is_file():
        subprocess.run([sys.executable, str(base / "package_assets.py")], check=True)
    handler = partial(SimpleHTTPRequestHandler, directory=str(Path(__file__).parent / "dist"))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"Berkeley Campus Walks: {url}\nClose this window to stop the local server.")
        webbrowser.open(url)
        server.serve_forever()

