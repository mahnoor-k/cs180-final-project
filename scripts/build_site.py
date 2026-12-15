"""Build the static site bundle into _site/ for GitHub Pages and Vercel."""
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent
SITE_DIR = ROOT / "_site"
PACKAGER = ROOT / "ascii" / "browser" / "package_assets.py"
BROWSER_DIST = ROOT / "ascii" / "browser" / "dist"

BLOG_FILES = ("index.html", "styles.css", "script.js", "favicon.svg")


def build() -> None:
    if PACKAGER.is_file():
        subprocess.run([sys.executable, str(PACKAGER)], check=True)

    if SITE_DIR.exists():
        shutil.rmtree(SITE_DIR)
    SITE_DIR.mkdir(parents=True, exist_ok=True)

    for filename in BLOG_FILES:
        src = ROOT / filename
        if src.is_file():
            shutil.copy2(src, SITE_DIR / filename)

    if BROWSER_DIST.is_dir():
        dest_dist = SITE_DIR / "ascii" / "browser" / "dist"
        dest_dist.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(
            BROWSER_DIST,
            dest_dist,
            ignore=shutil.ignore_patterns(".DS_Store", "__pycache__", "*.pyc"),
        )

    (SITE_DIR / ".nojekyll").write_text("", encoding="utf-8")


if __name__ == "__main__":
    build()
