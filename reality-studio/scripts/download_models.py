#!/usr/bin/env python
"""Pre-download every model Reality Studio uses so the demo works offline.

Usage (from reality-studio/):  backend/.venv/bin/python scripts/download_models.py [--cuda] [--whisper]
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.config import settings  # noqa: E402


def ultralytics_asset(name: str) -> None:
    from ultralytics.utils.downloads import attempt_download_asset

    dst = settings.weights_dir / name
    if dst.exists():
        print(f"  ok   {name}")
        return
    print(f"  get  {name}")
    attempt_download_asset(str(dst))


def hf_model(repo: str, kind: str) -> None:
    print(f"  get  {repo}")
    if kind == "depth":
        from transformers import AutoImageProcessor, AutoModelForDepthEstimation

        AutoImageProcessor.from_pretrained(repo)
        AutoModelForDepthEstimation.from_pretrained(repo)
    elif kind == "diffusers":
        from diffusers import AutoPipelineForImage2Image

        AutoPipelineForImage2Image.from_pretrained(repo)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cuda", action="store_true", help="also fetch the larger SAM 2.1 base model used on CUDA")
    ap.add_argument("--whisper", action="store_true", help="fetch RS_WHISPER_MODEL (needs requirements-optional.txt)")
    a = ap.parse_args()

    print(f"weights dir: {settings.weights_dir}")
    for name in ["mobile_sam.pt", "sam2.1_t.pt", settings.detector_model] + (["sam2.1_b.pt"] if a.cuda else []):
        ultralytics_asset(name)
    if settings.sam_model:
        ultralytics_asset(settings.sam_model)
    if settings.openvocab_model and settings.openvocab_model != "none":
        ultralytics_asset(settings.openvocab_model)
    if settings.depth_enabled:
        hf_model(settings.depth_model, "depth")
    if a.whisper:
        from faster_whisper import WhisperModel
        print(f"  get  whisper {settings.whisper_model or 'small.en'}")
        WhisperModel(settings.whisper_model or "small.en", device="cpu", compute_type="int8")
    print("done")


if __name__ == "__main__":
    main()
