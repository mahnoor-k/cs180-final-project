"""A single prioritized worker thread for accelerator-bound jobs.

Running SAM, depth and detection on one thread avoids contention on MPS/CUDA and lets interactive
requests (a user click) jump ahead of background maintenance (periodic re-segmentation, depth).
"""

from __future__ import annotations

import itertools
import logging
import queue
import threading
from concurrent.futures import Future
from typing import Any, Callable

log = logging.getLogger("reality.worker")

PRIORITY_SELECT = 0
PRIORITY_FIND = 1
PRIORITY_RESEG = 2
PRIORITY_DEPTH = 3
PRIORITY_DETECT = 4


class PriorityWorker:
    def __init__(self, name: str = "gpu-worker") -> None:
        self._q: queue.PriorityQueue = queue.PriorityQueue()
        self._seq = itertools.count()
        self._pending_keys: set[str] = set()
        self._lock = threading.Lock()
        self._thread = threading.Thread(target=self._run, name=name, daemon=True)
        self._thread.start()

    def submit(self, priority: int, fn: Callable[[], Any], key: str | None = None) -> Future | None:
        """Queue ``fn``. If ``key`` is given and a job with the same key is pending, the call is dropped."""
        with self._lock:
            if key is not None:
                if key in self._pending_keys:
                    return None
                self._pending_keys.add(key)
        fut: Future = Future()
        self._q.put((priority, next(self._seq), fn, fut, key))
        return fut

    def is_pending(self, key: str) -> bool:
        with self._lock:
            return key in self._pending_keys

    def _run(self) -> None:
        while True:
            _, _, fn, fut, key = self._q.get()
            try:
                if fut.set_running_or_notify_cancel():
                    fut.set_result(fn())
            except Exception as e:  # pragma: no cover - logged
                log.exception("worker job failed")
                fut.set_exception(e)
            finally:
                if key is not None:
                    with self._lock:
                        self._pending_keys.discard(key)
