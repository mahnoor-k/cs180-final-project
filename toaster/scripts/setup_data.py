"""One-command data setup for a fresh clone (cross-platform, no curl/unzip needed).

Downloads into DATA_DIR (default <repo>/data/toaster, override with TOASTER_DATA):
  * Faces in Things (official archive, 353 MB, SHA-256 checked)            -> required by the app
  * Face Research Lab London Set, 4 zips (~135 MB, CC BY 4.0)              -> example photos + tests (--skip-london)
  * MediaPipe face landmarker model (3.7 MB) into CACHE_DIR/models          -> required by the app
Already-present data is skipped, so it is safe to rerun. Finishes with a status check.

Usage: python scripts/setup_data.py [--skip-london] [--check]
"""

import argparse
import hashlib
import sys
import urllib.request
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from src.human_landmarks import MODEL_PATH, MODEL_URL
from src.utils import CACHE_DIR, DATA_DIR, FIT_DIR, MANIFEST, PROJECT

FIT_URL = "https://aka.ms/faces-dataset"
FIT_SHA256 = "c06b15e752738bc8761e84309e7f7c516949c48408288e06778f38b1967a32c2"
LONDON = {"neutral_front": 8541961, "smiling_front": 8541964, "neutral_left_3quarter": 8545675,
          "smiling_left_3quarter": 8545741}


def download(url, dst):
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_suffix(dst.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "toaster-setup/1.0"})
    with urllib.request.urlopen(req) as r, open(tmp, "wb") as f:
        total, done = int(r.headers.get("Content-Length") or 0), 0
        while chunk := r.read(1 << 20):
            f.write(chunk)
            done += len(chunk)
            if total:
                print(f"\r  {dst.name}: {done / 1e6:.0f} / {total / 1e6:.0f} MB", end="", flush=True)
    print()
    tmp.replace(dst)


def sha256(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def status():
    import pandas as pd
    need = pd.read_csv(MANIFEST / "object_landmarks.csv")
    need = need[need.status == "verified"].file
    have = sum((FIT_DIR / "images" / f).exists() for f in need)
    ex = pd.read_csv(MANIFEST / "queries.csv").path
    n_ex = sum((DATA_DIR / p).exists() for p in ex)
    feats = (CACHE_DIR / "features" / "gallery" / "ctx_rgb" / "clip.npy").exists()
    rows = [("Faces in Things gallery images", f"{have}/{len(need)}", have == len(need), "required"),
            ("MediaPipe face model", "present" if MODEL_PATH.exists() else "missing", MODEL_PATH.exists(), "required"),
            ("London example photos", f"{n_ex}/{len(ex)}", n_ex == len(ex), "optional: 'Try an example', tests"),
            ("Phase 1 cached features", "present" if feats else "missing", feats,
             "optional: CLIP comparison mode, Phase 1 scripts (python scripts/extract_features.py, ~35 min GPU)")]
    print(f"\nData directory: {DATA_DIR}\nCache directory: {CACHE_DIR}")
    for name, val, ok, note in rows:
        print(f"  [{'ok' if ok else '--'}] {name}: {val}   ({note})")
    ready = rows[0][2] and rows[1][2]
    print("\nReady: python app/server.py" if ready else "\nNot ready: rerun python scripts/setup_data.py")
    return ready


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-london", action="store_true")
    ap.add_argument("--check", action="store_true", help="only report what is present")
    a = ap.parse_args()
    if not a.check:
        if not (FIT_DIR / "images").exists():
            z = DATA_DIR / "FacesInThings.zip"
            if not z.exists():
                print("Downloading Faces in Things (353 MB)...")
                download(FIT_URL, z)
            print("Verifying checksum...")
            if sha256(z) != FIT_SHA256:
                sys.exit(f"Checksum mismatch for {z}; delete it and rerun.")
            print("Extracting...")
            with zipfile.ZipFile(z) as zf:
                zf.extractall(DATA_DIR)
        else:
            print("Faces in Things: already present")
        if not a.skip_london:
            for name, fid in LONDON.items():
                out = DATA_DIR / "london" / name
                if out.exists():
                    print(f"London {name}: already present")
                    continue
                z = DATA_DIR / "london" / f"{name}.zip"
                print(f"Downloading London Set {name}...")
                download(f"https://ndownloader.figshare.com/files/{fid}", z)
                with zipfile.ZipFile(z) as zf:
                    zf.extractall(out)
        if not MODEL_PATH.exists():
            print("Downloading MediaPipe face landmarker...")
            download(MODEL_URL, MODEL_PATH)
    sys.exit(0 if status() else 1)


if __name__ == "__main__":
    main()
