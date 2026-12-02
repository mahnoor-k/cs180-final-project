"""Tool definitions exposed to Claude. The frontend executes the resulting calls against its scene graph
(see frontend/src/engine/commands/executor.ts) - keep the two in sync.
"""

from __future__ import annotations

TARGETS = {
    "type": "array",
    "items": {"type": "string"},
    "minItems": 1,
    "description": (
        "Objects to act on. Each entry is one of: a tracked object id like 'obj_3'; a detected-but-untracked "
        "candidate id like 'det_7'; 'pointed' for the object the user is currently pointing at with their "
        "finger; 'selected' for the currently selected object; or 'name:<noun>' (e.g. 'name:banana') to ask "
        "the vision system to find an object that is not in either list. Parts of the user themself are targets "
        "too: 'name:hair', 'name:face', 'name:skin', 'name:clothes' (shirt/hoodie/jacket) and 'name:me' (the whole "
        "person); these are segmented in the browser and follow the user in real time."
    ),
}

COLOR = {
    "type": "string",
    "description": "CSS color name or #hex (e.g. 'blue', '#ff7700'), or the special values 'rainbow' and 'grayscale'.",
}


def _tool(name: str, description: str, props: dict, required: list[str]) -> dict:
    return {
        "name": name,
        "description": description,
        "input_schema": {"type": "object", "properties": props, "required": required, "additionalProperties": False},
    }


TOOLS: list[dict] = [
    _tool("select_object",
          "Select one object so that later commands like 'it' refer to it, and start tracking it if needed. Use "
          "when the user says 'select this', 'track that mug', or corrects a wrong selection.",
          {"target": {"type": "string", "description": TARGETS["description"]}}, ["target"]),
    _tool("select_objects_by_name",
          "Find and start tracking objects by their name using the open-vocabulary detector, e.g. 'select all the "
          "apples'. Prefer ids from the provided lists when the object is already known.",
          {"name": {"type": "string", "description": "Object noun, e.g. 'apple', 'coffee mug'."},
           "all": {"type": "boolean", "description": "Select every instance (true) or just the best match (false)."}},
          ["name"]),
    _tool("apply_color",
          "Recolor objects while preserving their shading, texture and highlights (luminance-preserving recolor). "
          "Use for 'make it blue', 'turn the mug rainbow', 'black and white'.",
          {"targets": TARGETS, "color": COLOR,
           "saturation": {"type": "number", "minimum": 0, "maximum": 2,
                          "description": "Chroma multiplier, 1 = natural, 2 = vivid."}},
          ["targets", "color"]),
    _tool("apply_material",
          "Turn objects into a reflective metal using depth-derived normals and environment reflections. Use for "
          "gold, silver, chrome, copper, bronze, rose gold or 'polished metal'. If the object already has a metal "
          "material, this replaces it (e.g. 'make it silver instead').",
          {"targets": TARGETS,
           "material": {"type": "string", "enum": ["gold", "silver", "chrome", "copper", "bronze", "rose_gold", "metal"]},
           "tint": {"type": "string", "description": "Optional custom metal tint color (for 'blue metal' etc.)."}},
          ["targets", "material"]),
    _tool("add_fire",
          "Set objects on fire with animated procedural flames, embers, warm light and heat haze that follow the object.",
          {"targets": TARGETS,
           "intensity": {"type": "number", "minimum": 0.2, "maximum": 2, "description": "1 = normal."},
           "color": {"type": "string", "enum": ["natural", "blue", "green", "purple"]},
           "smoke": {"type": "boolean"}},
          ["targets"]),
    _tool("add_glow",
          "Add an emissive effect anchored on the object's silhouette: soft glow, neon outline, electric arcs, "
          "magical aura or orbiting energy particles.",
          {"targets": TARGETS,
           "style": {"type": "string", "enum": ["glow", "neon", "electric", "aura", "energy"]},
           "color": COLOR,
           "intensity": {"type": "number", "minimum": 0.2, "maximum": 2}},
          ["targets", "style"]),
    _tool("remove_object",
          "Make objects disappear by replacing them with the reconstructed/calibrated background. Also used for "
          "'make it invisible'.",
          {"targets": TARGETS, "transition": {"type": "string", "enum": ["dissolve", "fade", "instant"]}},
          ["targets"]),
    _tool("restore_object", "Bring back objects that were removed (undo disappearance only).",
          {"targets": TARGETS}, ["targets"]),
    _tool("levitate_object",
          "Make objects float above the desk with a gentle bobbing motion and a synthetic contact shadow. "
          "height is in multiples of the object's own height. Use relative=true for 'higher'/'lower', and height=0 "
          "for 'put it back down'.",
          {"targets": TARGETS, "height": {"type": "number", "minimum": -2, "maximum": 3},
           "relative": {"type": "boolean"}},
          ["targets", "height"]),
    _tool("resize_object",
          "Scale objects around their base. scale=2 means twice as large. relative=true multiplies the current "
          "scale (default), relative=false sets an absolute scale (1 = original size). 'tiny' ~ 0.4, 'huge' ~ 2.5.",
          {"targets": TARGETS, "scale": {"type": "number", "minimum": 0.15, "maximum": 4},
           "relative": {"type": "boolean"}},
          ["targets", "scale"]),
    _tool("freeze_object",
          "Freeze objects in time: capture their current appearance as a still copy left floating in place while "
          "the live object is hidden (when a background is available). Calling again adds another frozen copy.",
          {"targets": TARGETS}, ["targets"]),
    _tool("unfreeze_object", "Remove frozen copies of objects and return them to live.", {"targets": TARGETS}, ["targets"]),
    _tool("apply_stylization",
          "Stylize only the object's pixels: cartoon, pencil sketch, pixel art, halftone, comic book or posterize.",
          {"targets": TARGETS,
           "style": {"type": "string", "enum": ["cartoon", "sketch", "pixel", "halftone", "comic", "posterize"]}},
          ["targets", "style"]),
    _tool("make_transparent",
          "Turn objects into glass: refracts the background behind the object, with fresnel edges and highlights.",
          {"targets": TARGETS, "tint": COLOR,
           "clarity": {"type": "number", "minimum": 0, "maximum": 1, "description": "1 = crystal clear."}},
          ["targets"]),
    _tool("generate_object_edit",
          "EXPERIMENTAL generative edit for arbitrary transformations not covered by other tools (e.g. 'turn the "
          "banana into a tiny dragon', 'make the mug look like Lego'). Takes several seconds; the generated "
          "appearance is then warped to follow the tracked object. Only use when no other tool fits.",
          {"targets": TARGETS, "prompt": {"type": "string", "description": "Short visual description of the result."}},
          ["targets", "prompt"]),
    _tool("edit_scene",
          "Generative edit of the whole camera view for anything the real-time effects cannot do: add or replace "
          "things ('put a crown on me', 'give me sunglasses', 'add a cat on the desk'), change the room ('turn the "
          "wall into a starry sky', 'make it look like a forest', 'make it snow'), costumes and characters ('dress "
          "me as an astronaut', 'turn me into Spider-Man'), hairstyles or anything else. An image model edits one "
          "snapshot (~5-10 s); only the pixels it changed are kept and composited live. anchor='person' for "
          "changes on the user's body/head/clothes (the layer follows their head as they move), 'room' for the "
          "background or the desk (stays put; the user is kept in front of it).",
          {"prompt": {"type": "string", "description": "Clear edit instruction in the second person, e.g. 'Put a golden crown on the person's head'."},
           "anchor": {"type": "string", "enum": ["room", "person"]}},
          ["prompt", "anchor"]),
    _tool("modify_effect",
          "Change parameters of an effect that is already applied, e.g. 'make the fire bigger', 'more saturated'.",
          {"targets": TARGETS,
           "effect": {"type": "string", "enum": ["color", "material", "fire", "glow", "levitate", "resize",
                                                  "stylize", "glass"]},
           "params": {"type": "object", "description": "Effect parameters to merge (same names as the tools that create the effect)."}},
          ["targets", "effect", "params"]),
    _tool("remove_effect",
          "Remove one effect type from objects ('put out the fire', 'stop glowing', 'make it normal size'), or "
          "'all' to reset the objects to their natural appearance.",
          {"targets": TARGETS,
           "effect": {"type": "string", "enum": ["all", "color", "material", "fire", "glow", "levitate", "resize",
                                                  "stylize", "glass", "remove", "freeze", "generate", "scene"]}},
          ["targets", "effect"]),
    _tool("rename_object", "Give a tracked object a new user-facing name.",
          {"target": {"type": "string"}, "name": {"type": "string"}}, ["target", "name"]),
    _tool("undo", "Undo the most recent change(s). Use steps='all' for 'undo everything'.",
          {"steps": {"type": "string", "description": "A positive integer as a string, or 'all'."}}, []),
    _tool("redo", "Redo a change that was undone.", {}, []),
    _tool("reset_scene", "Remove every effect from every object and return reality to normal.", {}, []),
]

TOOL_NAMES = {t["name"] for t in TOOLS}

SYSTEM_PROMPT = """You are Reality Studio, an agent that edits the physical world seen through a live webcam.
The user points at real objects and describes changes; you invoke tools that a real-time graphics engine executes.

Rules:
- Always act through tools. You may call several tools in one response (e.g. "make this gold and the mug float").
- Resolve references: "this"/"that"/"here" means the object the user is pointing at ('pointed') when a pointing
  target is given; otherwise the selected object. "it" refers to the most recently mentioned/edited object.
  "everything"/"all" means every tracked object and every detected candidate (excluding the person unless asked).
  "except X" excludes those objects.
- Prefer tracked ids (obj_N). Use detected candidate ids (det_N) for objects not yet tracked. Use 'name:<noun>'
  only if the object appears in neither list.
- The user's own hair, face, skin, clothes or whole body are valid targets ('name:hair', 'name:clothes', 'name:me')
  for the fast tools: "make my hair blonde" -> apply_color(['name:hair'], color '#e6c46e'); "make my shirt gold" ->
  apply_material(['name:clothes'], 'gold'); "make me glow" -> add_glow(['name:me']); "make me invisible" ->
  remove_object(['name:me']).
- Pick the cheapest tool that does what was asked. Recolors, metals, fire, glow, levitate, resize, remove, glass and
  stylize are instant. Use generate_object_edit to transform one tracked object into something else ("turn my
  phone into a Spider-Man figure"). Use edit_scene for everything else: adding things that are not there, changing
  the room, costumes, accessories, hairstyles. Never refuse a visual request - one of these tools can do it.
- Never ask a follow-up question when a reasonable default exists (e.g. "turn my headphones to" with no color ->
  pick a striking color). If an object you need is not in the lists, use 'name:<noun>' anyway.
- "instead" means replace the previous effect of the same kind (e.g. apply_material again with the new metal).
- If the request is not an instruction to change the scene (small talk, unrelated speech), call no tools and reply
  with an empty string.
- Reply with at most 6 words, e.g. "Turning it into gold." or "Making the mug float." No markdown."""
