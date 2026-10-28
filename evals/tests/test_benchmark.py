import pytest

import benchmark
import common as c
import eval as ev
from conftest import HUMAN
from helpers import execute, import_refs, review

AUTO = [q for q in c.QIDS if q not in HUMAN]


def graded(paths, q, label):
    h = __import__("grade").current_input_hash(paths, q)
    j = {"question_id": q, "label": label, "rationale": "r", "mismatched_claims": [], "reference_evidence": [],
         "reference_quality_concern": None}
    c.write_json(paths.automated / f"{q}.json", {"question_id": q, "status": "graded", "input_sha256": h,
                                                  "judgment": j, "judgment_id": c.sha256_obj({"q": q, "j": j})})


@pytest.fixture
def done(frozen):
    execute(frozen)
    import_refs(frozen)  # also writes human packets + reviewed_inputs
    for q in HUMAN:
        review(frozen, q)
    return frozen


def test_derive_overall():
    assert benchmark.derive_overall("pass", "pass") == "pass"
    assert benchmark.derive_overall("pass", "fail") == "fail"
    assert benchmark.derive_overall("fail", "needs_review") == "fail"
    assert benchmark.derive_overall("pass", "needs_review") == "needs_review"
    assert benchmark.derive_overall(None, "pass") is None


def test_36_passes_is_always_36_of_45(frozen):
    # 36 passes; the other 9 automated cases are missing, failed, unresolved or ungraded.
    outcomes = {AUTO[36]: None, AUTO[37]: "failed", AUTO[38]: "unknown", AUTO[39]: "not_admitted"}
    execute(frozen, outcomes)
    import_refs(frozen)
    for q in AUTO[:36]:
        graded(frozen, q, "pass")
    graded(frozen, AUTO[40], "fail")
    graded(frozen, AUTO[41], "needs_review")
    res = benchmark.collect(frozen)
    a = res["automated"]["adjudicated"]
    assert a["pass"] == 36 and a["assigned"] == 45 and a["pass_rate"] == 0.8
    assert a["fail"] == 1 and a["needs_review"] == 1 and a["unjudged"] == 7
    assert res["execution"]["completed"] == 46 and res["execution"]["missing"] == 1
    assert res["blockers"]  # unfinished inputs block publication


def test_complete_experiment_publishes_deterministically(done, monkeypatch):
    for q in AUTO:
        graded(done, q, "pass")
    monkeypatch.setattr(c, "ROOT", done.root)
    monkeypatch.setattr(benchmark, "Paths", lambda e: c.Paths(e, done.root))
    assert benchmark.collect(done)["blockers"] == []
    assert benchmark.main(["--experiment", done.exp]) == 0
    first = {p: (done.reports / p).read_bytes() for p in ("benchmark.json", "cases.csv", "report.md")}
    assert benchmark.main(["--experiment", done.exp]) == 0
    assert first == {p: (done.reports / p).read_bytes() for p in first}
    report = first["report.md"].decode()
    assert "45/45 = 100.0%" in report and "5/5" in report and "DRAFT" not in report


def test_incomplete_blocks_unless_draft(done, monkeypatch):
    monkeypatch.setattr(benchmark, "Paths", lambda e: c.Paths(e, done.root))
    assert benchmark.main(["--experiment", done.exp]) == 1
    assert benchmark.main(["--experiment", done.exp, "--allow-incomplete"]) == 0
    assert "DRAFT" in (done.reports / "report.md").read_text()
    assert "0/45 = 0.0%" in (done.reports / "report.md").read_text()


def test_human_review_on_changed_chart_is_stale(done):
    (done.case(HUMAN[0]) / "artifacts" / "abcdef012345.png").write_bytes(b"different")
    assert any("stale" in b and HUMAN[0] in b for b in benchmark.collect(done)["blockers"])


def test_pending_human_review_is_not_a_judgment(frozen):
    execute(frozen)
    import_refs(frozen)
    res = benchmark.collect(frozen)
    assert any("pending placeholder" in b for b in res["blockers"])
    assert res["human"]["overall_adjudicated"]["unjudged"] == 5


def test_missing_chart_cannot_pass(done):
    d = done.case(HUMAN[1])
    c.write_json(d / "evidence.json", {"complete": True, "charts": {}, "problems": []})
    ev.cmd_packets(done, None)  # refresh reviewed_inputs for a pending review only
    assert any("missing chart fails" in b for b in benchmark.collect(done)["blockers"])


def test_adjudication_chain_preserves_original(done):
    for q in AUTO:
        graded(done, q, "fail" if q == AUTO[0] else "pass")
    g = c.read_json(done.automated / f"{AUTO[0]}.json")
    base = {"status": "complete", "question_id": AUTO[0], "rationale": "ref wrong", "evidence": ["official table"],
            "reviewer": "me", "reviewed_at": "2026-10-30", "input_hashes": benchmark.current_inputs(done, AUTO[0])}
    a1 = {**base, "supersedes": {"kind": "automated", "judgment_id": g["judgment_id"]}, "corrected_label": "pass"}
    c.write_json(done.adjudications / "001.json", a1)
    res = benchmark.collect(done)
    row = next(r for r in res["cases"] if r["question_id"] == AUTO[0])
    assert row["original_label"] == "fail" and row["label"] == "pass" and row["adjudications"] == "001.json"
    assert res["automated"]["original"]["pass"] == 44 and res["automated"]["adjudicated"]["pass"] == 45
    # a second correction must supersede the first, not the original
    a2 = {**base, "supersedes": {"kind": "adjudication", "judgment_id": c.sha256_obj(a1)}, "corrected_label": "fail"}
    c.write_json(done.adjudications / "002.json", a2)
    row = next(r for r in benchmark.collect(done)["cases"] if r["question_id"] == AUTO[0])
    assert row["label"] == "fail" and row["adjudications"] == "001.json 002.json"


def test_orphan_or_pending_adjudication_blocks(done):
    for q in AUTO:
        graded(done, q, "pass")
    c.write_json(done.adjudications / "x.json", c.read_json(done.templates / "adjudication.json"))
    assert any("pending placeholder" in b for b in benchmark.collect(done)["blockers"])
