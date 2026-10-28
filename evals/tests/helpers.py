"""Builds a fully executed + imported experiment for grade/benchmark tests. No network."""
import common as c
import eval as ev
from conftest import HUMAN


def execute(paths, outcomes: dict | None = None) -> None:
    """Every case completed unless `outcomes` says otherwise; charts for human cases."""
    outcomes = outcomes or {}
    for q in c.QIDS:
        d = paths.case(q)
        out = outcomes.get(q, "completed")
        c.write_json(d / "request.json", {"question_id": q})
        if out is None:
            continue
        c.write_json(d / "state.json", {"question_id": q, "session_id": f"s-{q}", "run_id": f"r-{q}",
                                        "outcome": out, "timed_out": False})
        c.write_json(d / "terminal.json", {"status": out, "output": f"answer {q}", "elapsed_seconds": 10.0})
        charts = {}
        if q in HUMAN:
            (d / "artifacts").mkdir(parents=True, exist_ok=True)
            (d / "artifacts" / "abcdef012345.png").write_bytes(b"png" + q.encode())
            charts = {"abcdef012345.png": c.sha256_file(d / "artifacts" / "abcdef012345.png")}
        c.write_json(d / "evidence.json", {"complete": True, "charts": charts, "problems": []})
        if out == "completed":
            c.write_text(paths.agent / f"{q}.md", f"answer {q}")


def import_refs(paths) -> None:
    meta = c.read_json(paths.ref_meta)
    for r in meta["references"]:
        r.update(status="complete", model="claude-opus-5-5", effort="high", generated_at="2026-10-28",
                 accessed_at="2026-10-28", source_coverage="official")
        c.write_text(paths.claude_handoff / f"{r['question_id']}.md", f"reference {r['question_id']}")
    c.write_json(paths.ref_meta, meta)
    assert ev.cmd_import_references(paths, None) == 0


def review(paths, q, text="pass", chart="pass"):
    r = c.read_json(paths.human / f"{q}.json")
    r.update(status="complete", reviewer="me", reviewed_at="2026-10-29", text_label=text, chart_label=chart,
             rationale="checked", checklist={k: "pass" for k in r["checklist"]})
    c.write_json(paths.human / f"{q}.json", r)
