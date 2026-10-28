import json

import httpx
import pytest

import common as c
import grade
from helpers import execute, import_refs


def verdict(qid, label="pass", concern=None, **over):
    j = {"question_id": qid, "label": label, "rationale": "ok", "mismatched_claims": [],
         "reference_evidence": ["x"], "reference_quality_concern": concern, **over}
    return json.dumps(j)


def make(paths, monkeypatch, responder, model="gpt-6.1-sol"):
    monkeypatch.setenv("GRADER_URL", "https://grader.test/v1")
    monkeypatch.setenv("GRADER_KEY", "secret")
    calls = []

    def h(r):
        body = json.loads(r.content)
        calls.append(body)
        user = json.loads(body["messages"][1]["content"])
        out = responder(user)
        if isinstance(out, httpx.Response):
            return out
        return httpx.Response(200, json={"model": model, "usage": {"total_tokens": 5},
                                         "choices": [{"message": {"content": out}}]})
    return grade.Grader(grade.settings(paths), transport=httpx.MockTransport(h), sleep=lambda s: None), calls


@pytest.mark.parametrize("text,msg", [
    ("nope", "not JSON"), ("[]", "not a JSON object"), (verdict("q002"), "question_id"),
    (verdict("q001", "maybe"), "label"), (verdict("q001", rationale=" "), "rationale"),
    (verdict("q001", mismatched_claims="x"), "list of strings"),
    (verdict("q001", "fail", concern="reference wrong"), "needs_review"),
    (json.dumps({"question_id": "q001"}), "missing keys"),
])
def test_parse_rejects(text, msg):
    with pytest.raises(ValueError, match=msg):
        grade.parse_judgment(text, "q001")


def test_parse_accepts_fenced_json_and_concern_with_needs_review():
    j = grade.parse_judgment("```json\n" + verdict("q001", "needs_review", "vintage") + "\n```", "q001")
    assert j["label"] == "needs_review"


@pytest.fixture
def ready(frozen):
    execute(frozen, {"q002": "failed"})
    import_refs(frozen)
    return frozen


def test_grading_requires_a_passing_compatibility_check(ready, monkeypatch):
    g, _ = make(ready, monkeypatch, lambda u: verdict(u["question_id"]))
    with pytest.raises(SystemExit, match="--check"):
        grade.run(ready, g)
    assert grade.check(ready, g) == 0


def test_grades_45_only_and_marks_failed_execution_not_submitted(ready, monkeypatch):
    g, calls = make(ready, monkeypatch, lambda u: verdict(u["question_id"]))
    grade.check(ready, g)
    calls.clear()
    assert grade.run(ready, g) == 0
    assert len(calls) == 44  # 45 automated minus q002 which failed to execute
    assert all(b["reasoning_effort"] == "high" and b["model"] == "gpt-6.1-sol" and "tools" not in b for b in calls)
    assert c.read_json(ready.automated / "q002.json")["status"] == "not_submitted"
    assert not (ready.automated / "q011.json").exists()  # human case
    user = json.loads(calls[0]["messages"][1]["content"])
    assert user["reference"]["answer"] == "reference q001" and user["hermes_answer"] == "answer q001"
    calls.clear()
    assert grade.run(ready, g) == 0 and calls == []  # resume: hashes match, nothing regraded


def test_model_substitution_is_an_error(ready, monkeypatch):
    g, _ = make(ready, monkeypatch, lambda u: verdict(u["question_id"]), model="gpt-6.1-mini")
    assert grade.check(ready, g) == 1
    assert "frozen model" in c.read_json(ready.grades / "compatibility-check.json")["error"]


def test_transport_retries_then_error_is_kept_until_explicit_retry(ready, monkeypatch):
    g, calls = make(ready, monkeypatch, lambda u: verdict(u["question_id"]))
    grade.check(ready, g)
    bad, _ = make(ready, monkeypatch, lambda u: httpx.Response(502))
    assert grade.run(ready, bad, only=["q001"]) == 1
    rec = c.read_json(ready.automated / "q001.json")
    assert rec["status"] == "error" and len(rec["attempts"]) == 4
    calls.clear()
    assert grade.run(ready, g, only=["q001"]) == 1 and calls == []  # not retried silently
    assert grade.run(ready, g, retry_errors=True, only=["q001"]) == 0
    rec = c.read_json(ready.automated / "q001.json")
    assert rec["status"] == "graded" and rec["history"][0]["status"] == "error"


def test_invalid_response_is_a_grading_error_not_a_verdict(ready, monkeypatch):
    g, _ = make(ready, monkeypatch, lambda u: verdict(u["question_id"]))
    grade.check(ready, g)
    bad, _ = make(ready, monkeypatch, lambda u: verdict("q999"))
    grade.run(ready, bad, only=["q001"])
    assert "question_id" in c.read_json(ready.automated / "q001.json")["error"]


def test_stale_grade_is_not_overwritten(ready, monkeypatch):
    g, _ = make(ready, monkeypatch, lambda u: verdict(u["question_id"]))
    grade.check(ready, g)
    grade.run(ready, g, only=["q001"])
    (ready.agent / "q001.md").write_text("changed after grading")
    assert grade.run(ready, g, only=["q001"]) == 1
    assert c.read_json(ready.automated / "q001.json")["judgment"]["label"] == "pass"
