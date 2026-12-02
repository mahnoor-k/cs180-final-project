"""Live mode: say an edit, the webcam stream is edited in real time.

The browser streams the camera over WebRTC to Reactor's SANA-Streaming model, a realtime video *editing* model: it
changes only what the prompt names and carries the rest of the frame through from the source, chunk by chunk, so
edits stay on the person/object as they move without any segmentation or tracking on our side. This module only:

* ``POST /api/live/token``   exchanges the permanent ``rk_`` key for a short-lived JWT (the key never reaches the browser).
* ``POST /api/live/command`` turns a spoken sentence + the current edits into the new edits (Claude, with a rule-based
  fallback) and composes them into the single edit instruction SANA follows.
"""

from __future__ import annotations

import json
import logging
import os
import re
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException

from .config import settings

log = logging.getLogger("reality.live")
router = APIRouter(prefix="/api/live")

REACTOR_URL = "https://api.reactor.inc"
MAX_EDITS = 4
MAX_PROMPT = 1000  # X2.1 accepts up to 1000 characters

_http = None


def _client():
    global _http
    if _http is None:
        import httpx

        _http = httpx.AsyncClient(timeout=httpx.Timeout(15.0, connect=5.0))
    return _http


def _key() -> str:
    """The key may be added to .env while the server runs; re-read it instead of requiring a restart."""
    if not settings.reactor_api_key:
        try:
            from dotenv import dotenv_values

            root = Path(__file__).resolve().parents[2]
            for f in (root / ".env", root / "backend" / ".env"):
                v = (dotenv_values(f).get("REACTOR_API_KEY") or "").strip() if f.exists() else ""
                if v:
                    settings.reactor_api_key = v
                    break
        except Exception:
            pass
        settings.reactor_api_key = settings.reactor_api_key or os.environ.get("REACTOR_API_KEY", "").strip()
    return settings.reactor_api_key


USD_PER_SEC = {"reactor/sana-streaming": 0.0017, "reactor/xmax-x2-1": 0.0017}


def status() -> dict:
    ok = bool(_key())
    return {"available": ok, "model": settings.live_model, "usd_per_sec": USD_PER_SEC.get(settings.live_model),
            "error": None if ok else "REACTOR_API_KEY is not set"}


@router.post("/token")
async def token(req: dict | None = None) -> dict:
    model = (req or {}).get("model") or settings.live_model
    if model not in USD_PER_SEC:
        raise HTTPException(400, f"unsupported live model {model!r}")
    if not _key():
        raise HTTPException(503, "REACTOR_API_KEY is not set in reality-studio/.env")
    # one token per session: a token can only act on the session it created, so the browser reuses it
    # for that session's whole life (6 h is the server ceiling; idle sessions close after a minute anyway)
    body = {"expires_after": 6 * 3600, "authorization_details": [{
        "type": "session", "resources": {"models": {"match": [model]}},
        "constraints": {"max_sessions": 1}}]}
    r = await _client().post(f"{REACTOR_URL}/tokens", headers={"Reactor-API-Key": _key()}, json=body)
    if r.status_code >= 400:
        log.warning("reactor token failed: %s %s", r.status_code, r.text[:200])
        raise HTTPException(502, f"Reactor token request failed ({r.status_code}): {r.text[:200]}")
    data = r.json()
    return {"jwt": data.get("jwt"), "expiresAt": data.get("expires_at"), "model": model}


@router.post("/warm")
async def warm() -> dict:
    """Open the Claude connection when the page loads so the first spoken command isn't slowed by a cold start."""
    if not settings.claude_available:
        return {"ok": False}
    try:
        from .agent.claude_agent import agent

        await agent._get_client().messages.create(model=settings.anthropic_model, max_tokens=1,
                                                  messages=[{"role": "user", "content": "hi"}])
        return {"ok": True}
    except Exception as e:
        return {"ok": False, "error": str(e)[:200]}


# ---------------------------------------------------------------- command interpretation

PRESERVE = ("Preserve the person's identity, pose and existing body and head motion, the camera framing and the "
            "scene's lighting, and keep every part of the video not named above unchanged, with seamless temporal "
            "consistency across all frames.")

SYSTEM = f"""You control a live webcam video editor. A realtime video-EDITING model changes the webcam stream \
according to one edit instruction and carries everything it doesn't name through untouched. You keep the list of \
active edits. The user speaks continuously, so many utterances are not commands at all.

Given the current edits and what the user just said, call update_edits with the complete NEW list.
Each edit has:
- label: 1-4 words for the UI ("Blonde hair", "Silver crown", "Spider-Man phone", "Starry-sky wall").
- text: TWO sentences written for the video model: open with a verb (Change / Replace / Add / Remove / Turn), \
name the target by what it looks like NOW in the camera frame (you get a current frame when available: "the man's \
short dark-brown side-swept hair", "the black phone in his right hand", "the beige wall behind him") so the model \
edits exactly that, give 2-3 concrete visual details of the result (named color, material, texture) and one clause on \
how it looks under the scene's existing light. For color changes state the contrast with the current color so the \
change is unmistakable ("from dark brown to a bright platinum-golden blonde, clearly much lighter"). Never mention the \
frame, photo or camera. Do not add preservation clauses; they are appended automatically.
  The video model tracks what you name, so it handles recolors, material changes, replacing a visible object, \
background swaps, styles AND adding new things attached to the person or an object (a crown on the head, a fireball \
in the palm, flames on a mug, wings on the back). For additions say exactly what it is attached to and that it \
follows it as it moves. One clear change per edit.
  Examples:
  "Recolor the man's short dark-brown hair to a bright platinum-golden blonde, clearly much lighter than before, with \
natural pale highlights and the same cut and texture. The blonde strands catch the room light with a soft sheen."
  "Add a large ornate polished gold crown set with red gems resting on top of the man's dark-brown hair, staying \
tracked to his head as it moves. The gold reflects the room light with bright highlights."
  "Add a small roaring fireball of orange and yellow flames floating in the person's open right palm, following \
the hand as it moves. The fire casts a warm orange glow on the hand and face."
  "Replace the phone in the person's hand with a detailed Spider-Man action figure in red and blue, held the same way."
  "Replace the wall behind the person with a deep starry night sky with a faint purple Milky Way."
- "me/my/I" = the person in the video. "this/that/it" = the most recent edit's target.
- New request -> append. A change to an existing edit ("actually make it silver", "bigger") -> rewrite that edit in \
place. "remove the crown" -> drop it. "undo"/"undo that" -> drop the last edit. "undo everything"/"reset"/"back to \
normal" -> empty list. Conflicting edits (two hair colors) -> keep only the newer.
- If the utterance is not an instruction to change the video (chit-chat, thinking aloud, partial sentence), set \
ignore=true and return the edits unchanged.
- At most {MAX_EDITS} edits; drop the oldest if needed.
- reply: 2-6 words confirming what changed, e.g. "Blonde hair", "Crown added", "Back to reality"."""

TOOL = {
    "name": "update_edits",
    "description": "Set the complete new list of active edits.",
    "input_schema": {
        "type": "object",
        "properties": {
            "ignore": {"type": "boolean", "description": "true if the utterance is not an edit command"},
            "edits": {"type": "array", "items": {"type": "object", "properties": {
                "label": {"type": "string"}, "text": {"type": "string"}}, "required": ["label", "text"]}},
            "reply": {"type": "string"},
        },
        "required": ["ignore", "edits", "reply"],
    },
}

_RESET = re.compile(r"\b(undo (everything|all)|reset( reality| everything)?|back to (normal|reality)|clear (everything|all)|"
                    r"start over|remove (all|everything))\b", re.I)
_UNDO = re.compile(r"^\s*(undo( that| it| the last( one)?)?|go back|never ?mind)\s*[.!]?\s*$", re.I)
_VERB = re.compile(r"\b(make|turn|change|put|add|give|replace|set|paint|color|colour|dye|transform|swap|remove|"
                   r"erase|place|wear|dress)\b", re.I)


def compose(edits: list[dict]) -> str:
    """The single instruction the video model follows: every active edit, then what must stay fixed."""
    if not edits:
        return ""
    return (" ".join(e["text"] for e in edits) + " " + PRESERVE)[:MAX_PROMPT]


def _sentence(text: str) -> str:
    t = text.strip().rstrip(".!? ")
    t = re.sub(r"^\s*(hey reality|okay|ok|please|can you|could you)\s*,?\s*", "", t, flags=re.I)
    t = re.sub(r"\b(my|me)\b", lambda m: "the person's" if m.group(1).lower() == "my" else "the person", t, flags=re.I)
    return (t[:1].upper() + t[1:] + ".") if t else ""


def _label(text: str) -> str:
    words = re.sub(r"^\s*(hey reality|okay|ok|please|can you|could you)\s*,?\s*", "", text, flags=re.I).split()
    return " ".join(words[:4]).rstrip(".!?").capitalize()


def _result(ignore: bool, edits: list[dict], reply: str, source: str, t0: float | None = None) -> dict:
    out = {"ignore": ignore, "edits": edits, "prompt": compose(edits), "reply": reply, "source": source}
    if t0 is not None:
        out["latency_ms"] = round((time.perf_counter() - t0) * 1000)
    return out


def fallback(edits: list[dict], said: str) -> dict:
    """Rule-based interpretation when Claude isn't available (and the instant path for undo/reset)."""
    if _RESET.search(said):
        return _result(False, [], "Back to reality", "local")
    if _UNDO.match(said):
        return _result(False, edits[:-1], "Undone" if edits else "Nothing to undo", "local")
    if not _VERB.search(said):
        return _result(True, edits, "", "local")
    return _result(False, (edits + [{"label": _label(said), "text": _sentence(said)}])[-MAX_EDITS:], "On it", "local")


def _clean(edits: list) -> list[dict]:
    out = []
    for e in edits or []:
        if isinstance(e, str):
            e = {"label": _label(e), "text": e}
        if isinstance(e, dict) and str(e.get("text", "")).strip():
            out.append({"label": str(e.get("label") or _label(e["text"]))[:40], "text": str(e["text"]).strip()[:400]})
    out = out[-MAX_EDITS:]
    while len(out) > 1 and len(compose(out)) >= MAX_PROMPT:
        out.pop(0)
    return out


def _frame(image) -> list[dict]:
    """The browser's camera snapshot (data URL) as an image block, if it's a sane JPEG."""
    if not isinstance(image, str) or not image.startswith("data:image/jpeg;base64,") or len(image) > 400_000:
        return []
    return [{"type": "image", "source": {"type": "base64", "media_type": "image/jpeg",
                                         "data": image.split(",", 1)[1]}}]


@router.post("/compose")
async def compose_route(req: dict) -> dict:
    edits = _clean(req.get("edits"))
    return {"edits": edits, "prompt": compose(edits)}


@router.post("/command")
async def command(req: dict) -> dict:
    edits = _clean(req.get("edits"))
    said = str(req.get("said", "")).strip()[:400]
    if not said:
        return _result(True, edits, "", "local")
    t0 = time.perf_counter()
    if not settings.claude_available or _RESET.search(said) or _UNDO.match(said):
        return fallback(edits, said)
    try:
        from .agent.claude_agent import agent

        resp = await agent._get_client().messages.create(
            model=settings.anthropic_model, max_tokens=900, system=SYSTEM, tools=[TOOL],
            tool_choice={"type": "tool", "name": "update_edits"},
            messages=[{"role": "user", "content": _frame(req.get("image")) + [
                {"type": "text", "text": "Current edits: " + json.dumps(edits) + "\nUser said: " + json.dumps(said)}]}])
        for block in resp.content:
            if block.type == "tool_use":
                data = block.input or {}
                new = data.get("edits", edits)
                if isinstance(new, str):
                    new = json.loads(new)
                ignore = bool(data.get("ignore"))
                out = _result(ignore, edits if ignore else _clean(new), str(data.get("reply", ""))[:60], "claude", t0)
                log.info("live said=%r ignore=%s prompt=%r", said, ignore, out["prompt"])
                return out
    except Exception as e:  # network / quota / parsing: never leave the user without a response
        log.warning("live command via Claude failed: %s", e)
    return fallback(edits, said)
