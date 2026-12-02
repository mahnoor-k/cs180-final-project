"""Binary WebSocket framing shared with the frontend (see frontend/src/engine/protocol.ts).

Every binary message is: uint32 little-endian header length | UTF-8 JSON header | raw payload bytes.
"""

from __future__ import annotations

import json
import struct
from typing import Any


def pack(header: dict[str, Any], payload: bytes | bytearray | memoryview = b"") -> bytes:
    h = json.dumps(header, separators=(",", ":")).encode("utf-8")
    return struct.pack("<I", len(h)) + h + bytes(payload)


def unpack(data: bytes) -> tuple[dict[str, Any], memoryview]:
    if len(data) < 4:
        raise ValueError("message too short")
    (n,) = struct.unpack_from("<I", data, 0)
    if 4 + n > len(data):
        raise ValueError("bad header length")
    header = json.loads(bytes(data[4 : 4 + n]).decode("utf-8"))
    return header, memoryview(data)[4 + n :]
