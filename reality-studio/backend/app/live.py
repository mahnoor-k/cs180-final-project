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
MOTIONS = {"fly": "flying", "swim": "swimming through the air", "walk": "walking"}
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
- The user can draw in the air. When a sketch is pending you are told where it is, and the frame shows it as \
white lines with a dark edge (the user sees glowing ink; Reactor never sees the lines). Either the user just \
paused after drawing and said nothing ("[finished a sketch]"), or they say what it is or what to do with it ("a \
dragon", "make it real", "make it a sword", "this"/"it" right after drawing). In both cases set use_drawing=true \
and ADD the object; never ignore a finished sketch.
  * Decide what it depicts like a generous Pictionary player, using shape, place and what was said: a circle over \
the head -> a halo or a crown, a shape in or next to the hand -> something held (a ball, an apple, a sword), a \
heart in the air -> a glossy red heart, a rectangle on the wall -> a framed painting, a zigzag -> a lightning bolt, \
a star -> a gold star, a stick figure -> a small figurine. If it's truly an abstract scribble, choose one striking, \
plausible object of that outline (a glowing neon sculpture of the same curve is a good fallback).
  * Write an Add edit: a solid, photorealistic, three-dimensional object exactly where the sketch is (where in the \
frame and relative to the person and room) and at its size (in real terms, e.g. "about as tall as the person's \
head"), with real materials and a soft natural shadow. The words sketch, drawing, drawn, lines \
and outline must NOT appear in the edit. Keep it ONE or two short sentences, under 220 characters, so several \
drawn objects fit.
  * Set "floating": true when the object hangs free in the air or rests in the room rather than being worn, held \
or touching the person; the app then writes its position itself from the sketch box.
  * If it is a creature or vehicle that moves by itself (a bird, butterfly, dragon, bee, plane -> "fly"; a fish, \
whale, jellyfish -> "swim"; a cat, dog, dinosaur, car -> "walk"), set "motion" and put how it moves into "what" ("a \
small bluebird with its wings beating", "an orange goldfish with its tail swishing"). The app then moves it around \
the frame. Keep "motion" when rewriting it unless it becomes something that can't move.
  * Each finished sketch is a new object (append). Afterwards "it"/"that" means the latest drawn object: "make it \
a dragon"/"make it bigger" REWRITES that edit in place, still as an Add (the object exists only in the edited \
output, not the camera, so never "Replace" it).
  * Also set the edit's "what": the object alone with its look and materials, no position, size or attachment \
("a glossy three-dimensional red heart with mirror-like highlights"). The user can grab, carry, hold and throw drawn \
objects; the app re-places them from "what". When you rewrite a drawn object ("make it a dragon"), update "what" too.
  * reply: what it became, 1-3 words ("Gold star", "Halo", "Steel sword").
  Example: "Add a real steel longsword floating upright to the left of the person's head, about as tall as their \
head, with a polished blade and gold crossguard catching the room light."
- Name ONE place for each added object and never name other things in the room (a lamp, window, shelf, light \
source) in an Add edit: the video model turns whatever you name or imply into the object as well, which shows up as \
a duplicate. Describe light only as "the room light" or "a soft natural shadow".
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
                "label": {"type": "string"}, "text": {"type": "string"},
                "what": {"type": "string", "description": "drawn objects only: the object itself, no position or size"},
                "floating": {"type": "boolean", "description": "drawn objects only: true if it is free in the air, "
                             "not worn, held or touching the person"},
                "motion": {"type": "string", "enum": list(MOTIONS),
                           "description": "drawn objects only: how it moves by itself, if it is a creature or vehicle"}},
                "required": ["label", "text"]}},
            "reply": {"type": "string"},
            "use_drawing": {"type": "boolean", "description": "true if this command turns the air-drawn sketch into "
                            "something; the sketch is then erased from the video"},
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
    shown = [e for e in edits if not e.get("hidden")]
    if not shown:
        return ""
    return _clip(" ".join(e["text"] for e in shown), MAX_PROMPT - len(PRESERVE) - 1) + " " + PRESERVE


def _clip(text: str, n: int) -> str:
    """Cut at the last full sentence that fits, so the video model never gets half a clause."""
    if len(text) <= n:
        return text
    cut = text[:n]
    end = max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? "))
    return cut[: end + 1] if end > n // 2 else cut.rsplit(" ", 1)[0] + "."


def _drawing_note(d) -> str:
    """Tell Claude a sketch is on screen and exactly where, so the real object lands at the same place and size."""
    if not d:
        return ""
    try:
        box = {k: int(d[k]) for k in ("left", "right", "top", "bottom")}
    except (TypeError, KeyError, ValueError):
        return "A white air-drawn sketch is visible in the video.\n"
    return ("A white air-drawn sketch is visible in the video, spanning {left}-{right}% of the image width (from the "
            "left edge) and {top}-{bottom}% of its height (from the top). Place and size the object to fill that same "
            "region and say so in frame terms (e.g. 'filling the upper-left third of the frame').\n").format(**box)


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
            item = {"label": str(e.get("label") or _label(e["text"]))[:40], "text": _clip(str(e["text"]).strip(), 400)}
            item.update(_meta(e))
            out.append(item)
    out = out[-MAX_EDITS:]
    while len(out) > 1 and len(compose(out)) >= MAX_PROMPT:
        out.pop(0)
    return out


# ---------------------------------------------------------------- drawn objects you can grab, hold and throw

POSES = ("placed", "held", "worn")


def _box(d) -> dict | None:
    try:
        b = {k: max(0, min(100, int(d[k]))) for k in ("left", "right", "top", "bottom")}
    except (TypeError, KeyError, ValueError):
        return None
    return b if b["right"] > b["left"] and b["bottom"] > b["top"] else None


def _meta(e: dict) -> dict:
    """App-owned fields of a drawn object. Claude never sees these; they are carried across its rewrites."""
    m = {}
    if isinstance(e.get("what"), str) and e["what"].strip():
        m["what"] = e["what"].strip().rstrip(".")[:200]
    if isinstance(e.get("id"), str) and e["id"]:
        m["id"] = e["id"][:24]
    if (b := _box(e.get("box"))) is not None:
        m["box"] = b
    if e.get("pose") in POSES:
        m["pose"] = e["pose"]
    if e.get("hand") in ("left", "right"):
        m["hand"] = e["hand"]
    if e.get("hidden") is True:
        m["hidden"] = True
    if e.get("floating") is True:
        m["floating"] = True
    if e.get("motion") in MOTIONS:
        m["motion"] = e["motion"]
    return m


def _for_claude(edits: list[dict]) -> list[dict]:
    return [{k: e[k] for k in ("label", "text", "what", "motion") if k in e} for e in edits if not e.get("hidden")]


def _carry(old: list[dict], new: list[dict], drawing, sketch_id) -> list[dict]:
    """Re-attach object metadata after Claude rewrote the list: match by label, then description, then position.
    A drawn object Claude just created gets the sketch's id and box, and if it floats free its text is rewritten from
    the box (Claude's own position words were sometimes contradictory, "center ... middle-right", which X2.1 rendered
    as two objects)."""
    hidden = [e for e in old if e.get("hidden")]
    shown = [e for e in old if not e.get("hidden")]
    used: set[int] = set()
    for i, e in enumerate(new):
        if "what" not in e:
            continue
        j = next((j for j, o in enumerate(shown) if j not in used and "id" in o and o["label"] == e["label"]), None)
        if j is None:
            j = next((j for j, o in enumerate(shown) if j not in used and "id" in o and o.get("what") == e["what"]), None)
        if j is None and i < len(shown) and i not in used and "id" in shown[i]:
            j = i
        if j is not None:
            used.add(j)
            e.update({k: v for k, v in shown[j].items() if k in ("id", "box", "pose", "hand")})
        elif sketch_id and (b := _box(drawing)) and not any(x.get("id") == sketch_id for x in new):
            e.update({"id": str(sketch_id)[:24], "box": b, "pose": "placed"})
            if e.get("floating") or e.get("motion"):
                e["text"] = place_text(e["what"], b, "placed", motion=e.get("motion"))
    for e in new:
        e.pop("floating", None)
    return (new + hidden)[-MAX_EDITS - len(hidden):]


def _region(b: dict) -> str:
    cx, cy = (b["left"] + b["right"]) / 2, (b["top"] + b["bottom"]) / 2
    h = "left" if cx < 36 else "right" if cx > 64 else ""
    v = "upper" if cy < 36 else "lower" if cy > 64 else ""
    return f"{v}-{h}" if v and h else (v or h or "center") + ("" if not (v or h) else " part")


def _single(what: str) -> str:
    """'a gold star' -> 'a single gold star': counting words keep the video model to exactly one copy."""
    return "a single " + re.sub(r"^(a|an|one|the|single)\s+", "", what.strip(), flags=re.I)


def place_text(what: str, box: dict | None, pose: str, hand: str | None = None, motion: str | None = None,
               heading: str | None = None) -> str:
    """The edit for a drawn object at its current place, written from templates so moving it needs no LLM call.
    One place only, and nothing else in the room is named: X2.1 turns named or implied things (a lamp for 'light')
    into the object too."""
    what = _single(what)
    if pose == "held":
        return (f"Add {what}, held firmly in the person's {hand or 'raised'} hand and gripped by the fingers, "
                "moving with the hand as it moves.")
    b = box or {"left": 40, "right": 60, "top": 30, "bottom": 60}
    span = (f"spanning about {b['left']}-{b['right']}% of the width and {b['top']}-{b['bottom']}% of the height "
            "from the left and top")
    if motion in MOTIONS:
        toward = f" toward the {heading}" if heading in ("left", "right") else ""
        if motion == "walk":
            return (f"Add {what} walking{toward} along the bottom edge of the frame, {span}, in mid-stride, with a "
                    "soft contact shadow.")
        return f"Add {what} {MOTIONS[motion]}{toward} in the {_region(b)} of the frame, {span}, in motion."
    if b["bottom"] >= 92:
        return f"Add {what} resting on the bottom edge of the frame, {span}, with a soft contact shadow."
    return f"Add {what} floating in mid-air in the {_region(b)} of the frame, {span}, with a soft natural shadow."


ATTACH_SYSTEM = """A live webcam video editor adds virtual objects to the video. The user just dropped a virtual \
object somewhere in the frame; you see the camera frame with the drop spot outlined in white lines. Decide whether the \
drop lands ON the person and, if so, how they would naturally wear or hold it there: on top of the head -> worn on \
the head (a crown, hat or halo; a creature perches on the head), over the eyes or face -> worn on the face, at the \
neck -> hanging around the neck, on the chest or shoulder -> pinned on the chest or perched on the shoulder, at a hand \
-> held in that hand. If the spot is beside or away from the person, on_person=false.
When on_person: text is ONE Add sentence under 220 characters for the video model, naming where it is attached on \
the person and that it stays attached as they move, e.g. "Add a glossy red heart-shaped crown worn on top of the \
man's dark hair, staying on his head as he moves." Never mention lines, sketch or drop. reply: 1-3 words \
("Crown on", "On your shoulder")."""

ATTACH_TOOL = {
    "name": "place_object",
    "description": "Say whether the dropped object lands on the person and how it attaches.",
    "input_schema": {"type": "object", "properties": {
        "on_person": {"type": "boolean"}, "text": {"type": "string"}, "reply": {"type": "string"}},
        "required": ["on_person"]},
}


@router.post("/place")
async def place(req: dict) -> dict:
    """Move, hold or hide a drawn object. With ``ask``, Claude decides whether a drop on the person means wearing it."""
    edits = _clean(req.get("edits"))
    oid = req.get("id")
    i = next((i for i, e in enumerate(edits) if e.get("id") == oid), None)
    if i is None:
        return {"edits": edits, "prompt": compose(edits), "changed": False}
    e = edits[i]
    pose = req.get("pose") if req.get("pose") in POSES else "placed"
    # a wander step racing a grab or a drop onto the person must not undo it
    if req.get("wander") and (e.get("hidden") or e.get("pose", "placed") != "placed" or not e.get("motion")):
        return {"edits": edits, "prompt": compose(edits), "changed": False}
    if req.get("remove"):
        edits.pop(i)
        return {"edits": edits, "prompt": compose(edits), "changed": True}
    if req.get("hidden"):
        e["hidden"] = True
        return {"edits": edits, "prompt": compose(edits), "changed": True}
    e.pop("hidden", None)
    if (b := _box(req.get("box"))) is not None:
        e["box"] = b
    hand = req.get("hand") if req.get("hand") in ("left", "right") else None
    what = e.get("what") or e["label"].lower()
    if req.get("ask"):
        if not settings.claude_available:
            return {"edits": edits, "prompt": compose(edits), "changed": False}
        try:
            from .agent.claude_agent import agent

            resp = await agent._get_client().messages.create(
                model=settings.anthropic_model, max_tokens=300, system=ATTACH_SYSTEM, tools=[ATTACH_TOOL],
                tool_choice={"type": "tool", "name": "place_object"},
                messages=[{"role": "user", "content": _frame(req.get("image")) + [{"type": "text", "text":
                          f"Object: {what}. Dropped at {e['box']['left']}-{e['box']['right']}% of the width and "
                          f"{e['box']['top']}-{e['box']['bottom']}% of the height (from the left and top)."}]}])
            data = next((b.input for b in resp.content if b.type == "tool_use"), None) or {}
            log.info("attach %s at %s -> %s", what, e["box"], data)
            text = str(data.get("text") or "").strip()
            if data.get("on_person") and text:
                e.update(text=_clip(text, 300), pose="worn")
                return {"edits": edits, "prompt": compose(edits), "changed": True,
                        "reply": str(data.get("reply") or "")[:40]}
        except Exception as ex:
            log.warning("attach via Claude failed: %s", ex)
        return {"edits": edits, "prompt": compose(edits), "changed": False}
    heading = req.get("heading") if req.get("heading") in ("left", "right") else None
    motion = e.get("motion") if pose == "placed" else None
    e.update(text=place_text(what, e.get("box"), pose, hand, motion, heading), pose=pose)
    if hand and pose == "held":
        e["hand"] = hand
    else:
        e.pop("hand", None)
    return {"edits": edits, "prompt": compose(edits), "changed": True}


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
    auto = bool(req.get("auto")) and bool(req.get("drawing"))
    if not said and not auto:
        return _result(True, edits, "", "local")
    t0 = time.perf_counter()
    if auto and not settings.claude_available:
        return _result(True, edits, "", "local")
    if not settings.claude_available or _RESET.search(said) or _UNDO.match(said):
        return fallback(edits, said)
    try:
        from .agent.claude_agent import agent

        resp = await agent._get_client().messages.create(
            model=settings.anthropic_model, max_tokens=900, system=SYSTEM, tools=[TOOL],
            tool_choice={"type": "tool", "name": "update_edits"},
            messages=[{"role": "user", "content": _frame(req.get("image")) + [
                {"type": "text", "text": _drawing_note(req.get("drawing"))
                 + "Current edits: " + json.dumps(_for_claude(edits)) + "\nUser said: " + (json.dumps(said) if said else "[finished a sketch]")}]}])
        for block in resp.content:
            if block.type == "tool_use":
                data = block.input or {}
                new = data.get("edits", edits)
                if isinstance(new, str):
                    new = json.loads(new)
                ignore = bool(data.get("ignore"))
                if not ignore:
                    new = _carry(edits, _clean(new), req.get("drawing"), req.get("sketch_id"))
                out = _result(ignore, edits if ignore else new, str(data.get("reply", ""))[:60], "claude", t0)
                out["use_drawing"] = bool(data.get("use_drawing")) and not ignore and bool(req.get("drawing"))
                log.info("live said=%r ignore=%s prompt=%r", said, ignore, out["prompt"])
                return out
    except Exception as e:  # network / quota / parsing: never leave the user without a response
        log.warning("live command via Claude failed: %s", e)
    return fallback(edits, said)
