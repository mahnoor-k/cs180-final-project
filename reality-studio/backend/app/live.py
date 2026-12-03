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
ANCHORS = ("worn", "held", "surface", "air")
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
# with a new background the room light changes too; what must survive is the person and their outline
PRESERVE_BG = ("Keep the person's identity, face, clothing, pose and motion exactly as they are, fully in front of the "
               "new background with crisp natural edges around hair, shoulders and hands, keep every other part of the "
               "video not named above unchanged, with seamless temporal consistency across all frames.")

SYSTEM = f"""You control a live webcam video editor. A realtime video-EDITING model changes the webcam stream \
according to one edit instruction and carries everything it doesn't name through untouched. You keep the list of \
active edits. The user speaks continuously, so many utterances are not commands at all.

Given the current edits and what the user just said, call update_edits with the complete NEW list.
Each edit has:
- label: 1-4 words for the UI naming the result, never generic ("Blonde hair", "Park bench", "Silver crown", "Spider-Man phone", "Starry-sky wall").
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
  "Replace the entire background behind the person, the beige wall, white door and wooden shelf, with a deep \
starry night sky with a faint purple Milky Way and a distant mountain ridge."
- Background changes ("put me on a beach", "change the background to space", "take me to Tokyo"): set \
"background": true and label it "<Scene> background". The text replaces EVERYTHING behind the person, not just the \
wall: "Replace the entire background behind the person, <everything visible behind them now: the wall, door, \
shelves, furniture>, with <the new scene: 2-3 concrete details with near and far depth>. The person stays in front, \
lit softly by the new scene's light." Here, naming what is behind the person is right: all of it is being replaced. \
There is only ever ONE background: a new background request rewrites the existing background edit in place (never \
add a second); "remove the background"/"back to my room" drops it.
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
  * Snap it to what the sketch touches and ALWAYS set "anchor" on a drawn object: "worn" if it is on or around the head, face, neck, chest \
or shoulders (write it worn there and staying on as they move: a circle over the head is a halo or crown on the \
head); "held" if it is in, on or right next to a hand (write it held in that hand, gripped by the fingers, moving \
with the hand); "surface" if it sits at the bottom of the frame or on a desk, table or shelf; "air" anywhere else, \
hanging free. For "surface" and "air" the app writes the position itself from the sketch box (resting with a \
contact shadow, or floating in place).
  * If it is a creature or vehicle that moves by itself (a bird, butterfly, dragon, bee, plane -> "fly"; a fish, \
whale, jellyfish -> "swim"; a cat, dog, dinosaur, car -> "walk"), set "motion" and put how it moves into "what" ("a \
small bluebird with its wings beating", "an orange goldfish with its tail swishing"). The app then moves it around \
the frame. Keep "motion" when rewriting it unless it becomes something that can't move.
  * Each finished sketch is a new object (append). Afterwards "it"/"that" means the latest drawn object: "make it \
a dragon"/"make it bigger" REWRITES that edit in place, still as an Add (the object exists only in the edited \
output, not the camera, so never "Replace" it).
  * Also set the edit's "what": the object alone with its look and materials, no position, size or attachment \
("a glossy three-dimensional red heart with mirror-like highlights"). The app re-places moving creatures from \
"what". When you rewrite a drawn object ("make it a dragon"), update "what" too.
  * Moving a drawn object by voice rewrites its edit in place and sets "anchor" again: "put it on my head" -> worn on \
the head; "put it in my hand"/"give it to me" -> held; "put it down"/"on the table" -> surface; "move it left/up", \
"closer to me" -> same object, new place (one place only); "make it bigger"/"twice as big" -> same object, new size. \
The user watches a mirror image, so their left is the RIGHT side of the frame: "move it left" -> toward the right \
side of the frame (the person's left).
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
                "anchor": {"type": "string", "enum": list(ANCHORS),
                           "description": "drawn objects only: what it is snapped to (worn on the person, held in a "
                           "hand, resting on a surface, or free in the air)"},
                "background": {"type": "boolean", "description": "true if this edit replaces the background"},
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
    """The single instruction the video model follows: every active edit (a new background first, as it frames
    everything else), then what must stay fixed."""
    if not edits:
        return ""
    ordered = sorted(edits, key=lambda e: not e.get("background"))
    keep = PRESERVE_BG if ordered[0].get("background") else PRESERVE
    return _clip(" ".join(e["text"] for e in ordered), MAX_PROMPT - len(keep) - 1) + " " + keep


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
    # one background at a time: the newest wins
    last_bg = max((i for i, e in enumerate(out) if e.get("background")), default=None)
    out = [e for i, e in enumerate(out) if not e.get("background") or i == last_bg]
    out = out[-MAX_EDITS:]
    while len(out) > 1 and len(compose(out)) >= MAX_PROMPT:
        out.pop(0)
    return out


# ---------------------------------------------------------------- drawn objects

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
    if e.get("anchor") in ANCHORS:
        m["anchor"] = e["anchor"]
    elif e.get("floating") is True:
        m["anchor"] = "air"
    if e.get("background") is True:
        m["background"] = True
    if e.get("motion") in MOTIONS:
        m["motion"] = e["motion"]
    return m


def _for_claude(edits: list[dict]) -> list[dict]:
    return [{k: e[k] for k in ("label", "text", "what", "motion", "background") if k in e} for e in edits]


def _carry(old: list[dict], new: list[dict], drawing, sketch_id) -> list[dict]:
    """Re-attach object metadata after Claude rewrote the list: match by label, then description, then position.
    A drawn object Claude just created gets the sketch's id and box, and if it floats free its text is rewritten from
    the box (Claude's own position words were sometimes contradictory, "center ... middle-right", which X2.1 rendered
    as two objects)."""
    used: set[int] = set()
    for i, e in enumerate(new):
        if "what" not in e:
            continue
        j = next((j for j, o in enumerate(old) if j not in used and "id" in o and o["label"] == e["label"]), None)
        if j is None:
            j = next((j for j, o in enumerate(old) if j not in used and "id" in o and o.get("what") == e["what"]), None)
        if j is None and i < len(old) and i not in used and "id" in old[i]:
            j = i
        anchor = e.get("anchor")
        if j is not None:
            used.add(j)
            e.update({k: v for k, v in old[j].items() if k in ("id", "box", "pose")})
        elif sketch_id and (b := _box(drawing)) and not any(x.get("id") == sketch_id for x in new):
            e.update({"id": str(sketch_id)[:24], "box": b, "pose": "placed"})
            if anchor in ("air", "surface") or e.get("motion"):
                e["text"] = place_text(e["what"], b, "placed", motion=e.get("motion"), rest=anchor == "surface")
        # snapped onto the person, it stops wandering and follows them
        if "id" in e and anchor:
            e["pose"] = {"worn": "worn", "held": "held"}.get(anchor, "placed")
    for e in new:
        e.pop("anchor", None)
    return new[-MAX_EDITS:]


def _region(b: dict) -> str:
    cx, cy = (b["left"] + b["right"]) / 2, (b["top"] + b["bottom"]) / 2
    h = "left" if cx < 36 else "right" if cx > 64 else ""
    v = "upper" if cy < 36 else "lower" if cy > 64 else ""
    return f"{v}-{h}" if v and h else (v or h or "center") + ("" if not (v or h) else " part")


def _single(what: str) -> str:
    """'a gold star' -> 'a single gold star': counting words keep the video model to exactly one copy."""
    return "a single " + re.sub(r"^(a|an|one|the|single)\s+", "", what.strip(), flags=re.I)


def place_text(what: str, box: dict | None, pose: str, hand: str | None = None, motion: str | None = None,
               heading: str | None = None, rest: bool = False) -> str:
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
    if rest:
        return (f"Add {what} resting on the surface in the {_region(b)} of the frame, {span}, with a soft contact "
                "shadow where it touches.")
    return (f"Add {what} floating in mid-air in the {_region(b)} of the frame, {span}, gently bobbing, with a soft "
            "natural shadow.")


@router.post("/place")
async def place(req: dict) -> dict:
    """Move a wandering drawn creature one step along its walk."""
    edits = _clean(req.get("edits"))
    oid = req.get("id")
    i = next((i for i, e in enumerate(edits) if e.get("id") == oid), None)
    if i is None:
        return {"edits": edits, "prompt": compose(edits), "changed": False}
    e = edits[i]
    # a step racing a voice command that put it on the person must not undo that
    if req.get("wander") and (e.get("pose", "placed") != "placed" or not e.get("motion")):
        return {"edits": edits, "prompt": compose(edits), "changed": False}
    if (b := _box(req.get("box"))) is not None:
        e["box"] = b
    heading = req.get("heading") if req.get("heading") in ("left", "right") else None
    what = e.get("what") or e["label"].lower()
    e.update(text=place_text(what, e.get("box"), "placed", motion=e.get("motion"), heading=heading), pose="placed")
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
