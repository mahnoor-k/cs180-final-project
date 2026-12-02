"""Synthesize an original, low-volume carillon phrase for the esplanade."""

from pathlib import Path
import wave
import numpy as np


def run():
    rate = 22050
    out = np.zeros(rate * 11)
    rng = np.random.default_rng(1915)
    for at, f, level in [
        (0, 392, 0.70),
        (1.05, 493.88, 0.60),
        (1.95, 440, 0.57),
        (3.42, 293.66, 0.72),
    ]:
        n = round(at * rate)
        t = np.arange(len(out) - n) / rate
        s = np.zeros_like(t)
        for ratio, amp, decay in [
            (0.5, 0.35, 2.0),
            (1, 0.58, 2.6),
            (1.19, 0.22, 1.55),
            (1.50, 0.26, 1.8),
            (2.0, 0.25, 1.3),
            (2.62, 0.12, 0.7),
            (3.04, 0.09, 0.5),
            (4.18, 0.05, 0.37),
        ]:
            s += (
                amp
                * np.sin(np.pi * 2 * f * ratio * t + rng.uniform(0, 0.2))
                * np.exp(-t / decay)
            )
        out[n:] += s * level * (1 - np.exp(-t * 62))
    for delay, amp in [(0.139, 0.15), (0.263, 0.10), (0.407, 0.05)]:
        d = round(rate * delay)
        out[d:] += out[:-d].copy() * amp
    out[-rate:] *= np.linspace(1, 0, rate)
    with wave.open(
        str(Path(__file__).resolve().parents[1] / "data" / "carillon.wav"), "wb"
    ) as f:
        f.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        f.writeframes((out / max(abs(out)) * 0.27 * 32767).astype("<i2").tobytes())


if __name__ == "__main__":
    run()
