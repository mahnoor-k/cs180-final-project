"""Optional local speech-to-text with faster-whisper (used when browser speech recognition is unavailable,
e.g. Firefox, or when the user prefers fully local transcription). Enabled by ``RS_WHISPER_MODEL``."""

from __future__ import annotations

import io
import logging
import threading
import time

from ..config import settings
from ..devices import DEVICE

log = logging.getLogger("reality.whisper")


class Transcriber:
    def __init__(self) -> None:
        self.model_name = settings.whisper_model
        self._model = None
        self._lock = threading.Lock()
        self.error: str | None = None
        self.last_latency_ms = 0.0
        if not self.model_name:
            self.error = "RS_WHISPER_MODEL not set"
        else:
            try:
                import faster_whisper  # noqa: F401
            except Exception:
                self.error = "faster-whisper not installed (pip install -r requirements-optional.txt)"

    @property
    def available(self) -> bool:
        return self.error is None

    def status(self) -> dict:
        return {"available": self.available, "model": self.model_name or None, "error": self.error}

    def transcribe(self, audio: bytes) -> dict:
        if not self.available:
            raise RuntimeError(self.error)
        from faster_whisper import WhisperModel

        with self._lock:
            if self._model is None:
                cuda = DEVICE.device == "cuda"
                self._model = WhisperModel(self.model_name, device="cuda" if cuda else "cpu",
                                           compute_type="float16" if cuda else "int8")
            t0 = time.perf_counter()
            segments, info = self._model.transcribe(io.BytesIO(audio), beam_size=1, vad_filter=True,
                                                    language="en")
            text = " ".join(s.text.strip() for s in segments).strip()
            self.last_latency_ms = (time.perf_counter() - t0) * 1000
        return {"text": text, "latency_ms": round(self.last_latency_ms, 1), "model": self.model_name}


transcriber = Transcriber()
