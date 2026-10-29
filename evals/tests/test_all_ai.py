import benchmark
import common as c
import eval as ev
import grade
from conftest import fill
from helpers import execute, import_refs
from test_grade import make, verdict


def test_all_50_ai_end_to_end(root, monkeypatch):
    paths = c.Paths("all-ai", root)
    ev.cmd_init(paths, None)
    fill(paths)
    cfg = c.read_json(paths.config)
    cfg["human_case_ids"] = []
    c.write_json(paths.config, cfg)
    assert c.validate_preparation(paths) == []
    assert ev.cmd_freeze(paths, None) == 0
    execute(paths)
    import_refs(paths)
    grader, calls = make(paths, monkeypatch, lambda u: verdict(u["question_id"]))
    assert grade.check(paths, grader) == 0
    calls.clear()
    assert grade.run(paths, grader) == 0
    assert len(calls) == 50
    result = benchmark.collect(paths)
    assert result["blockers"] == []
    assert result["automated"]["original"]["assigned"] == 50
    assert result["automated"]["original"]["pass_rate"] == 1
    assert result["human"]["overall_original"]["assigned"] == 0
    report = benchmark.render_report(paths, result, c.read_json(paths.frozen / "provenance.json"), False)
    assert "50/50 = 100.0%" in report
    assert "| Human " not in report
    assert "chart images are not evaluated" in report
