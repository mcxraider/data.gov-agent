import pytest

import common as c
import eval as ev
from conftest import HUMAN, fill


def test_init_creates_placeholders_and_never_overwrites(root):
    paths = c.Paths("t-1", root)
    ev.cmd_init(paths, None)
    assert c.is_placeholder_text((paths.claude_handoff / "q001.md").read_text())
    (paths.claude_handoff / "q001.md").write_text("my reference")
    cfg = c.read_json(paths.config)
    cfg["notes"] = "mine"
    c.write_json(paths.config, cfg)
    ev.cmd_init(paths, None)
    assert (paths.claude_handoff / "q001.md").read_text() == "my reference"
    assert c.read_json(paths.config)["notes"] == "mine"


def test_unfilled_inputs_block_preparation(root):
    paths = c.Paths("t-1", root)
    ev.cmd_init(paths, None)
    errs = c.validate_preparation(paths)
    assert any("status" in e for e in errs)
    assert any("human_case_ids" in e for e in errs)
    assert any("q001: chart_required" in e for e in errs)
    assert any("profile.role" in e for e in errs)
    assert ev.cmd_freeze(paths, None) == 1
    assert not paths.manifest.exists()


def test_filled_inputs_validate_and_split_45_5(root):
    paths = c.Paths("t-1", root)
    ev.cmd_init(paths, None)
    fill(paths)
    assert c.validate_preparation(paths) == []
    sp = c.split(c.read_json(paths.config))
    assert len(sp["automated"]) == 45 and sp["human"] == HUMAN


@pytest.mark.parametrize("mutate,msg", [
    (lambda cfg, ov: cfg.update(human_case_ids=["q011"] * 5), "unique"),
    (lambda cfg, ov: cfg.update(human_case_ids=["q011", "q012", "q013", "q014", "q099"]), "unknown"),
    (lambda cfg, ov: ov["questions"].pop(), "q001..q050"),
    (lambda cfg, ov: ov["questions"].__setitem__(1, dict(ov["questions"][0])), "duplicates"),
    (lambda cfg, ov: ov["questions"][10].update(chart_required=False), "human (chart) case"),
    (lambda cfg, ov: ov["questions"][0].update(original_question="edited"), "source wording"),
    (lambda cfg, ov: ov["questions"][0].update(behaviour_class="forecasting"), "acceptable_behaviour"),
    (lambda cfg, ov: ov["questions"][0].update(relative_time=None), "relative_time"),
    (lambda cfg, ov: ov["questions"][0].update(added_instructions=c.MARKER), c.MARKER),
])
def test_preparation_rejects(root, mutate, msg):
    paths = c.Paths("t-1", root)
    ev.cmd_init(paths, None)
    fill(paths)
    cfg, ov = c.read_json(paths.config), c.read_json(paths.overrides)
    mutate(cfg, ov)
    c.write_json(paths.config, cfg)
    c.write_json(paths.overrides, ov)
    assert any(msg in e for e in c.validate_preparation(paths))


def test_freeze_is_immutable_and_keeps_wording_apart(frozen):
    q = c.read_json(frozen.frozen / "questions.json")["questions"]
    assert len(q) == 50 and q[10]["assignment"] == "human"
    with pytest.raises(SystemExit, match="already frozen"):
        ev.cmd_freeze(frozen, None)
    exp = frozen.frozen_experiment()
    assert "Policy maker" in exp["instructions"] and "2026-10-28" in exp["instructions"]
    packet = (frozen.reports / "reference-packet.md").read_text()
    assert "Policy maker" in packet and "agent-answer" not in packet


def test_effective_question_keeps_added_instructions_separate():
    o = {"revised_question": "How many?", "added_instructions": "Include a bar chart."}
    assert c.effective_question(o) == "How many?\n\nInclude a bar chart."


def test_tampered_freeze_is_detected(frozen):
    (frozen.frozen / "split.json").write_text("{}")
    with pytest.raises(SystemExit, match="changed after freeze"):
        ev.verify_frozen(frozen)


def test_partial_reference_import_then_completion(frozen):
    import types
    from helpers import import_refs
    meta = c.read_json(frozen.ref_meta)
    for r in meta["references"]:
        r.update(status="complete", model="m", effort="high", generated_at="d", accessed_at="d", source_coverage="s")
    c.write_json(frozen.ref_meta, meta)
    (frozen.claude_handoff / "q003.md").write_text("reference q003")
    assert ev.cmd_import_references(frozen, types.SimpleNamespace(only=["q003"])) == 0
    refs = c.read_json(frozen.claude / "references.json")
    assert list(refs["references"]) == ["q003"] and refs["complete"] is False
    import_refs(frozen)  # the other 49 later; q003 unchanged, so accepted
    assert c.read_json(frozen.claude / "references.json")["complete"] is True
