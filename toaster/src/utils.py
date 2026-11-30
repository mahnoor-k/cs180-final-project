"""Paths, seeding, devices and run logging for the pareidolia project (self-contained)."""

import json
import os
import platform
import random
import subprocess
import sys
from pathlib import Path

import numpy as np
import yaml

PROJECT = Path(__file__).resolve().parents[1]          # toaster/
REPO = PROJECT.parent
DATA_DIR = Path(os.environ.get("TOASTER_DATA", REPO / "data" / "toaster"))
CACHE_DIR = Path(os.environ.get("TOASTER_CACHE", REPO / "cache" / "toaster"))
SHARED_CACHE = REPO / "cache"                          # model weights: open_clip/, hf/, torch/
FIT_DIR = DATA_DIR / "FacesInThings"
RESULTS = PROJECT / "results" / "phase1"
FIGURES = PROJECT / "figures" / "phase1"
MANIFEST = PROJECT / "data_manifest"


def set_seed(seed=0):
    import torch  # imported lazily: the demo app does not need PyTorch
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    torch.cuda.manual_seed_all(seed)


def get_device(name="auto"):
    import torch
    if name != "auto":
        return torch.device(name)
    if torch.cuda.is_available():
        return torch.device("cuda")
    if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cpu")


def load_config(path):
    with open(PROJECT / path if not Path(path).is_absolute() else path) as f:
        return yaml.safe_load(f)


def write_run_info(out_dir, config):
    """Save the config and environment (git commit, versions, GPU) next to a run's outputs."""
    import torch
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    with open(out_dir / "config.yaml", "w") as f:
        yaml.safe_dump(config, f, sort_keys=False)
    try:
        commit = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True, cwd=REPO).stdout.strip() or None
    except Exception:
        commit = None
    env = {"python": sys.version.split()[0], "platform": platform.platform(), "torch": torch.__version__,
           "cuda": torch.version.cuda, "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else None,
           "git_commit": commit, "argv": sys.argv}
    (out_dir / "env.json").write_text(json.dumps(env, indent=2))
