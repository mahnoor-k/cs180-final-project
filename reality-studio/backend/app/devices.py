"""Hardware detection: pick CUDA > MPS > CPU and describe it for the UI."""

from __future__ import annotations

import platform
from dataclasses import dataclass, asdict

from .config import settings


@dataclass
class DeviceInfo:
    device: str  # "cuda" | "mps" | "cpu"
    name: str
    vram_gb: float | None
    fp16: bool
    platform: str

    def as_dict(self) -> dict:
        return asdict(self)


def detect_device() -> DeviceInfo:
    try:
        import torch
    except Exception:
        return DeviceInfo("cpu", platform.processor() or "CPU", None, False, platform.platform())

    want = settings.device
    if want in ("auto", "cuda") and torch.cuda.is_available():
        props = torch.cuda.get_device_properties(0)
        return DeviceInfo("cuda", props.name, round(props.total_memory / 1e9, 1), True, platform.platform())
    if want in ("auto", "mps") and getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
        return DeviceInfo("mps", f"Apple {platform.machine()} GPU (MPS)", None, False, platform.platform())
    return DeviceInfo("cpu", platform.processor() or platform.machine(), None, False, platform.platform())


DEVICE = detect_device()
