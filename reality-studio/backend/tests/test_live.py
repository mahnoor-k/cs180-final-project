import asyncio

from app.live import MAX_PROMPT, PRESERVE, PRESERVE_BG, _carry, _clean, _clip, _drawing_note, compose, place, place_text


def test_clip_ends_on_a_full_sentence():
    text = "A" * 300 + ". " + "B" * 200 + "."
    assert _clip(text, 400) == "A" * 300 + "."
    assert _clip("short.", 400) == "short."


def test_clip_without_sentence_break_cuts_at_a_word():
    out = _clip("word " * 100, 400)
    assert len(out) <= 400 and out.endswith("word.")


def test_drawing_note_reports_the_sketch_region():
    note = _drawing_note({"left": 15, "right": 38, "top": 19, "bottom": 53})
    assert "15-38% of the image width" in note and "19-53% of its height" in note
    assert _drawing_note(True) == "A white air-drawn sketch is visible in the video.\n"
    assert _drawing_note(None) == ""


def test_compose_keeps_preserve_clause_when_edits_are_long():
    edits = [{"label": "x", "text": "Add a thing. " * 40} for _ in range(4)]
    out = compose(edits)
    assert len(out) <= MAX_PROMPT and out.endswith(PRESERVE)


HEART = {"label": "Red heart", "text": "Add a red heart on the wall.", "what": "a glossy red heart", "id": "d1",
         "box": {"left": 10, "right": 30, "top": 20, "bottom": 50}, "pose": "placed"}


def test_carry_keeps_object_metadata_across_a_claude_rewrite():
    new = [{"label": "Brass dragon", "text": "Add a brass dragon.", "what": "a brass dragon"}]
    out = _carry([HEART], new, None, None)
    assert out[0]["id"] == "d1" and out[0]["box"] == HEART["box"]


def test_carry_gives_a_new_drawn_object_the_sketch_box():
    new = [dict(HEART), {"label": "Star", "text": "Add a gold star.", "what": "a gold star"}]
    for k in ("id", "box", "pose"):
        new[0].pop(k)
    out = _carry([HEART], new, {"left": 60, "right": 80, "top": 10, "bottom": 30}, "d2")
    assert [e["id"] for e in out] == ["d1", "d2"] and out[1]["box"]["left"] == 60


def test_place_moves_a_drawn_object_without_an_llm():
    moved = asyncio.run(place({"edits": [HEART], "id": "d1", "box": {"left": 60, "right": 80, "top": 70, "bottom": 95}}))
    e = moved["edits"][0]
    assert e["box"]["left"] == 60 and "bottom edge" in e["text"] and e["text"].startswith("Add a single glossy red heart")


def test_one_background_at_a_time_and_it_goes_first():
    beach = {"label": "Beach background", "text": "Replace the entire background with a beach.", "background": True}
    space = {"label": "Space background", "text": "Replace the entire background with space.", "background": True}
    out = _clean([beach, HEART, space])
    assert [e["label"] for e in out] == ["Red heart", "Space background"]
    p = compose(out)
    assert p.startswith("Replace the entire background with space.") and p.endswith(PRESERVE_BG)


def test_a_sketch_snaps_to_what_it_touches():
    box = {"left": 40, "right": 60, "top": 60, "bottom": 85}
    mug = [{"label": "Mug", "text": "Add a mug.", "what": "a blue mug", "anchor": "surface"}]
    out = _carry([], _clean(mug), box, "d4")
    assert "resting on the surface" in out[0]["text"] and "contact shadow" in out[0]["text"] and "anchor" not in out[0]
    crown = [{"label": "Crown", "text": "Add a gold crown worn on the head.", "what": "a gold crown", "anchor": "worn"}]
    out = _carry([], _clean(crown), box, "d5")
    assert out[0]["text"] == crown[0]["text"] and out[0]["pose"] == "worn"


def test_putting_a_creature_on_the_head_stops_its_walk():
    bird = dict(HEART, what="a bluebird", motion="fly")
    new = _clean([{"label": "Red heart", "text": "Add a bluebird perched on the person's head.", "what": "a bluebird",
                   "motion": "fly", "anchor": "worn"}])
    out = _carry([bird], new, None, None)
    assert out[0]["pose"] == "worn" and out[0]["id"] == "d1"
    r = asyncio.run(place({"edits": out, "id": "d1", "box": {"left": 5, "right": 20, "top": 5, "bottom": 25},
                           "wander": True}))
    assert not r["changed"] and "perched" in r["edits"][0]["text"]


def test_new_floating_object_gets_one_templated_place():
    new = [{"label": "Star", "text": "Add a gold star in the center, filling the middle-right.", "what": "a gold star",
            "floating": True}]
    out = _carry([], _clean(new), {"left": 70, "right": 90, "top": 10, "bottom": 30}, "d3")
    t = out[0]["text"]
    assert t.startswith("Add a single gold star") and "upper-right" in t and "center" not in t and "bobbing" in t


def test_place_text_names_the_region():
    assert "upper-left" in place_text("a star", {"left": 5, "right": 20, "top": 5, "bottom": 20}, "placed")


def test_a_drawn_creature_moves_with_its_heading():
    bird = dict(HEART, what="a small bluebird with its wings beating", motion="fly")
    r = asyncio.run(place({"edits": [bird], "id": "d1", "box": {"left": 5, "right": 20, "top": 5, "bottom": 25},
                           "heading": "left", "wander": True}))
    t = r["edits"][0]["text"]
    assert r["changed"] and "flying toward the left in the upper-left" in t and r["edits"][0]["motion"] == "fly"
