"""Periodic satellite refresh loop used by the normal browser-game launcher."""

from __future__ import annotations

import argparse
from pathlib import Path
from threading import Event
import time

if __package__:
    from .acquire import acquire_latest
else:
    from acquire import acquire_latest


def refresh_forever(output_dir: Path, stop_event: Event | None = None, interval_seconds: int = 300) -> None:
    stop_event = stop_event or Event()
    while not stop_event.is_set():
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
        stop_event.wait(interval_seconds)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args(argv)
    refresh_forever(args.output_dir)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
