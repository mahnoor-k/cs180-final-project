"""Claude as the reality-editing agent.

Stateless per request: the frontend sends the instruction together with a compact description of the scene
(tracked objects + their effects, detected candidates, the selection and the pointing target) and a condensed
conversation history. Claude answers with tool calls, which are returned to the browser and executed there
against the scene graph by the same executor that runs the local fallback parser.
"""

from __future__ import annotations

import json
import logging
import time
from typing import Any

from ..config import settings
from .tools import SYSTEM_PROMPT, TOOL_NAMES, TOOLS

log = logging.getLogger("reality.agent")


class AgentUnavailable(RuntimeError):
    pass


class ClaudeAgent:
    def __init__(self) -> None:
        self._client = None
        self._effort_ok = True

    @property
    def available(self) -> bool:
        return settings.claude_available

    def _get_client(self):
        if not settings.claude_available:
            raise AgentUnavailable("ANTHROPIC_API_KEY is not set")
        if self._client is None:
            import anthropic

            self._client = anthropic.AsyncAnthropic(api_key=settings.anthropic_api_key, max_retries=1, timeout=20.0)
        return self._client

    @staticmethod
    def build_context(req: dict[str, Any]) -> str:
        scene = {
            "tracked_objects": req.get("objects") or [],
            "detected_candidates": req.get("candidates") or [],
            "selected": req.get("selected"),
            "pointing": req.get("pointed"),
            "undo_available": req.get("canUndo", False),
            "redo_available": req.get("canRedo", False),
            "background_calibrated": req.get("backgroundReady", False),
        }
        return "Scene state:\n" + json.dumps(scene, separators=(",", ":"))

    def build_messages(self, req: dict[str, Any]) -> list[dict]:
        messages: list[dict] = []
        for turn in (req.get("history") or [])[-8:]:
            role = "assistant" if turn.get("role") == "assistant" else "user"
            text = str(turn.get("text", "")).strip()[:400]
            if not text:
                continue
            if messages and messages[-1]["role"] == role:
                messages[-1]["content"] += "\n" + text
            else:
                messages.append({"role": role, "content": text})
        if messages and messages[0]["role"] == "assistant":
            messages.pop(0)
        content: list[dict] = []
        snap = req.get("snapshot")
        if snap and settings.allow_snapshots:
            content.append({"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": snap}})
        content.append({"type": "text", "text": self.build_context(req) + "\n\nInstruction: " +
                        str(req.get("instruction", ""))[:600]})
        if messages and messages[-1]["role"] == "user":
            messages.append({"role": "assistant", "content": "OK."})
        messages.append({"role": "user", "content": content})
        return messages

    async def run(self, req: dict[str, Any]) -> dict[str, Any]:
        client = self._get_client()
        t0 = time.perf_counter()
        kwargs: dict[str, Any] = dict(model=settings.anthropic_model, max_tokens=1024, system=SYSTEM_PROMPT,
                                      tools=TOOLS, messages=self.build_messages(req))
        if self._effort_ok and settings.anthropic_effort:
            kwargs["output_config"] = {"effort": settings.anthropic_effort}
        import anthropic

        try:
            resp = await client.messages.create(**kwargs)
        except anthropic.BadRequestError as e:
            # some models do not support the effort parameter - retry once without it
            if "output_config" in kwargs and "effort" in str(e).lower():
                self._effort_ok = False
                kwargs.pop("output_config")
                resp = await client.messages.create(**kwargs)
            else:
                raise
        actions, texts = [], []
        for block in resp.content:
            if block.type == "tool_use" and block.name in TOOL_NAMES:
                actions.append({"tool": block.name, "input": dict(block.input or {})})
            elif block.type == "text":
                texts.append(block.text)
        return {
            "source": "claude",
            "model": resp.model,
            "reply": " ".join(t.strip() for t in texts if t.strip())[:120],
            "actions": actions,
            "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
            "usage": {"input_tokens": resp.usage.input_tokens, "output_tokens": resp.usage.output_tokens},
        }


    async def locate(self, jpeg_b64: str, width: int, height: int, query: str, want_all: bool) -> list[dict]:
        """Ask Claude to point at ``query`` in a frame (used when the detectors find nothing, e.g. "my hair").

        Returns instances ``{"label": str, "points": [(x, y), ...]}`` in pixel coordinates of the image.
        """
        client = self._get_client()
        tool = {
            "name": "point_at",
            "description": "Report where the requested thing is visible in the image.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "instances": {
                        "type": "array",
                        "description": "Each visible instance of the requested thing (empty if it is not visible).",
                        "items": {
                            "type": "object",
                            "properties": {
                                "label": {"type": "string", "description": "short name, e.g. 'headphones'"},
                                "points": {
                                    "type": "array", "minItems": 1, "maxItems": 3,
                                    "description": "1-3 points clearly inside the thing (not on its edge or on "
                                                   "anything in front of it), in pixel coordinates of this image",
                                    "items": {"type": "object", "properties": {"x": {"type": "number"},
                                                                               "y": {"type": "number"}},
                                              "required": ["x", "y"]},
                                },
                            },
                            "required": ["label", "points"],
                        },
                    },
                },
                "required": ["instances"],
            },
        }
        text = (f"This webcam image is {width}x{height} pixels (x to the right, y down, origin top-left). "
                f"Point at: {query}. " + ("Include every instance." if want_all else "Only the best match.") +
                " 'my'/'me' refers to the person in the image. If it is not visible, return no instances.")
        resp = await client.messages.create(
            model=settings.anthropic_model, max_tokens=400, tools=[tool],
            tool_choice={"type": "tool", "name": "point_at"},
            messages=[{"role": "user", "content": [
                {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": jpeg_b64}},
                {"type": "text", "text": text}]}])
        out = []
        for block in resp.content:
            if block.type != "tool_use":
                continue
            insts = (block.input or {}).get("instances", []) or []
            if isinstance(insts, str):  # occasionally the array arrives JSON-encoded
                try:
                    insts = json.loads(insts)
                except ValueError:
                    insts = []
            for inst in insts if isinstance(insts, list) else []:
                if not isinstance(inst, dict):
                    continue
                pts = []
                for p in inst.get("points", []) or []:
                    if isinstance(p, dict):
                        x, y = p.get("x"), p.get("y")
                    elif isinstance(p, (list, tuple)) and len(p) == 2:
                        x, y = p
                    else:
                        continue
                    try:
                        x, y = float(x), float(y)
                    except (TypeError, ValueError):
                        continue
                    if 0 <= x < width and 0 <= y < height:
                        pts.append((x, y))
                if pts:
                    out.append({"label": str(inst.get("label") or query)[:40], "points": pts[:3]})
        return out if want_all else out[:1]


agent = ClaudeAgent()
