from app.agent.tools import TOOL_NAMES, TOOLS

REQUIRED = {
    "select_object", "select_objects_by_name", "apply_color", "apply_material", "add_fire", "add_glow",
    "remove_object", "restore_object", "levitate_object", "resize_object", "freeze_object", "unfreeze_object",
    "apply_stylization", "make_transparent", "generate_object_edit", "modify_effect", "remove_effect", "undo",
    "redo", "reset_scene",
}


def test_all_spec_tools_defined():
    assert REQUIRED <= set(TOOL_NAMES)


def test_tool_schemas_well_formed():
    for t in TOOLS:
        s = t["input_schema"]
        assert s["type"] == "object"
        assert set(s.get("required", [])) <= set(s.get("properties", {})), t["name"]
        assert t["description"]
