"""Runtime configuration, read from environment variables (and an optional .env file)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

try:
    from dotenv import load_dotenv

    _ROOT = Path(__file__).resolve().parents[2]
    load_dotenv(_ROOT / ".env")
    load_dotenv(Path(__file__).resolve().parents[1] / ".env")
except Exception:  # pragma: no cover - dotenv is optional
    pass


def _env(name: str, default: str) -> str:
    v = os.environ.get(name)
    return default if v is None or v.strip() == "" else v.strip()


def _env_bool(name: str, default: bool) -> bool:
    v = os.environ.get(name)
    if v is None or v.strip() == "":
        return default
    return v.strip().lower() in {"1", "true", "yes", "on"}


@dataclass
class Settings:
    # Claude
    anthropic_api_key: str = field(default_factory=lambda: _env("ANTHROPIC_API_KEY", ""))
    anthropic_model: str = field(default_factory=lambda: _env("ANTHROPIC_MODEL", "claude-haiku-5-5"))
    anthropic_effort: str = field(default_factory=lambda: _env("ANTHROPIC_EFFORT", "low"))
    allow_snapshots: bool = field(default_factory=lambda: _env_bool("RS_ALLOW_SNAPSHOTS", True))

    # Devices / models
    device: str = field(default_factory=lambda: _env("RS_DEVICE", "auto"))  # auto|cuda|mps|cpu
    segmenter: str = field(default_factory=lambda: _env("RS_SEGMENTER", "auto"))  # auto|sam2|mobile_sam|grabcut
    sam_model: str = field(default_factory=lambda: _env("RS_SAM_MODEL", ""))  # e.g. sam2.1_b.pt
    sam2_memory: bool = field(default_factory=lambda: _env_bool("RS_SAM2_MEMORY", False))
    depth_enabled: bool = field(default_factory=lambda: _env_bool("RS_DEPTH", True))
    depth_model: str = field(
        default_factory=lambda: _env("RS_DEPTH_MODEL", "depth-anything/Depth-Anything-V2-Small-hf")
    )
    detector_model: str = field(default_factory=lambda: _env("RS_DETECTOR", "yolo11n-seg.pt"))
    openvocab_model: str = field(default_factory=lambda: _env("RS_OPENVOCAB", "yoloe-26s-seg.pt"))  # or yolov8s-worldv2.pt, "none"
    # generative edits (cloud image model, see app/gen/genedit.py)
    gemini_api_key: str = field(default_factory=lambda: _env("GEMINI_API_KEY", ""))
    image_model: str = field(default_factory=lambda: _env("RS_IMAGE_MODEL", "gemini-3.1-flash-lite-image"))
    # live mode: realtime video-to-video editing of the webcam stream (Reactor SANA-Streaming, see app/live.py)
    reactor_api_key: str = field(default_factory=lambda: _env("REACTOR_API_KEY", ""))
    live_model: str = field(default_factory=lambda: _env("RS_LIVE_MODEL", "reactor/xmax-x2-1"))
    whisper_model: str = field(default_factory=lambda: _env("RS_WHISPER_MODEL", ""))  # e.g. small.en

    # Tracking
    track_width: int = field(default_factory=lambda: int(_env("RS_TRACK_WIDTH", "640")))
    reseg_interval: float = field(default_factory=lambda: float(_env("RS_RESEG_INTERVAL", "0")))  # 0 = auto

    weights_dir: Path = field(
        default_factory=lambda: Path(_env("RS_WEIGHTS_DIR", str(Path(__file__).resolve().parents[1] / "weights")))
    )
    host: str = field(default_factory=lambda: _env("RS_HOST", "127.0.0.1"))
    port: int = field(default_factory=lambda: int(_env("RS_PORT", "8765")))

    @property
    def claude_available(self) -> bool:
        return bool(self.anthropic_api_key)


settings = Settings()
settings.weights_dir.mkdir(parents=True, exist_ok=True)
