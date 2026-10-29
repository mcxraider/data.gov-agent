"""Offline benchmark: reads saved artifacts only. No network, no model calls.

    python evals/scripts/benchmark.py --experiment tap-eval-001 [--allow-incomplete]

Writes runs/<exp>/reports/{benchmark.json, cases.csv, report.md}. Denominators are fixed: the frozen assignments
and 50 executions — a missing, failed or unresolved case is never dropped.
Output is a pure function of the saved inputs (no timestamps), so an unchanged experiment
reproduces byte-identical reports.
"""
from __future__ import annotations

import argparse
import csv
import io
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import common as c  # noqa: E402
from common import LABELS, QIDS, Paths, read_json, sha256_file, sha256_obj, write_json, write_text  # noqa: E402

CHECKLIST_VALUES = ("pass", "fail", "n/a")
EXEC_CATEGORY = {
    "completed": "completed", "failed": "execution_failure", "interrupted": "execution_failure",
    "cancelled": "execution_failure", "not_admitted": "infrastructure_failure",
    "admission_expired": "infrastructure_failure", "unknown": "unresolved", "lookup_expired": "unresolved",
}


def derive_overall(text: str | None, chart: str | None) -> str | None:
    if text is None or chart is None:
        return None
    if "fail" in (text, chart):
        return "fail"
    return "pass" if (text, chart) == ("pass", "pass") else "needs_review"


def current_inputs(paths: Paths, qid: str) -> dict:
    return {"answer_sha256": sha256_file(paths.agent / f"{qid}.md"),
            "reference_sha256": sha256_file(paths.claude / f"{qid}.md")}


def check_human(paths: Paths, qid: str, review: dict | None) -> list[str]:
    if review is None:
        return [f"{qid}: human review file missing (run `eval.py packets`)"]
    if review.get("status") != "complete":
        return [f"{qid}: human review is a pending placeholder"]
    errs = []
    for k in ("reviewer", "reviewed_at"):
        if not review.get(k):
            errs.append(f"{qid}: human review {k} is empty")
    for k in ("text_label", "chart_label"):
        if review.get(k) not in LABELS:
            errs.append(f"{qid}: human review {k} must be one of {LABELS}")
    if not (review.get("rationale") or "").strip():
        errs.append(f"{qid}: human review rationale is empty")
    bad = [k for k, v in (review.get("checklist") or {}).items() if v not in CHECKLIST_VALUES]
    if bad or not review.get("checklist"):
        errs.append(f"{qid}: checklist items need pass/fail/n/a: {bad}")
    import eval as ev  # the hashes a packet would show now
    if review.get("reviewed_inputs") != ev.human_inputs(paths, qid):
        errs.append(f"{qid}: human review was made against different answer/reference/chart files (stale)")
    ev_ = read_json(paths.case(qid) / "evidence.json") or {}
    if review.get("chart_label") == "pass" and not ev_.get("charts"):
        errs.append(f"{qid}: chart_label is pass but no chart was collected; a missing chart fails")
    return errs


def load_adjudications(paths: Paths) -> tuple[list[dict], list[str]]:
    adj, errs = [], []
    for p in sorted(paths.adjudications.glob("*.json")):
        a = read_json(p)
        name = p.name
        if a.get("status") != "complete":
            errs.append(f"adjudication {name} is a pending placeholder")
            continue
        sup = a.get("supersedes") or {}
        if sup.get("kind") not in ("automated", "human", "adjudication") or not sup.get("judgment_id"):
            errs.append(f"adjudication {name}: supersedes.kind/judgment_id missing")
            continue
        for k in ("question_id", "rationale", "reviewer", "reviewed_at"):
            if not a.get(k):
                errs.append(f"adjudication {name}: {k} is empty")
        if not a.get("evidence"):
            errs.append(f"adjudication {name}: evidence is empty")
        if a.get("input_hashes") != current_inputs(paths, a.get("question_id", "")):
            errs.append(f"adjudication {name}: input_hashes do not match the current answer/reference")
        a["_file"], a["_id"] = name, sha256_obj({k: v for k, v in a.items() if not k.startswith("_")})
        adj.append(a)
    return adj, errs


def apply_adjudications(start_id: str, kind: str, labels: dict, adj: list[dict], errs: list[str], qid: str):
    """Follow the supersedes chain from the original judgment. Returns (labels, chain of files)."""
    chain, cur = [], start_id
    while True:
        nxt = [a for a in adj if a["supersedes"]["judgment_id"] == cur and a.get("question_id") == qid]
        if not nxt:
            return labels, chain
        if len(nxt) > 1:
            errs.append(f"{qid}: {len(nxt)} adjudications supersede the same judgment {cur[:12]}")
            return labels, chain
        a = nxt[0]
        a["_used"] = True
        labels = dict(labels)
        if kind == "automated":
            if a.get("corrected_label") not in LABELS:
                errs.append(f"adjudication {a['_file']}: corrected_label must be one of {LABELS}")
                return labels, chain
            labels["label"] = a["corrected_label"]
        else:
            for k in ("text", "chart"):
                v = a.get(f"corrected_{k}_label")
                if v is not None:
                    if v not in LABELS:
                        errs.append(f"adjudication {a['_file']}: corrected_{k}_label must be one of {LABELS}")
                        return labels, chain
                    labels[k] = v
            labels["overall"] = derive_overall(labels["text"], labels["chart"])
        chain.append(a["_file"])
        cur = a["_id"]


def collect(paths: Paths) -> dict:
    blockers: list[str] = []
    warnings: list[str] = []
    exp = paths.frozen_experiment()
    import eval as ev
    try:
        ev.verify_frozen(paths)
    except SystemExit as e:
        blockers.append(str(e))
    qs = {q["id"]: q for q in read_json(paths.frozen / "questions.json")["questions"]}
    sp = read_json(paths.frozen / "split.json")
    if sp != c.split(exp):
        blockers.append("frozen split does not match experiment assignments")
    refs = read_json(paths.claude / "references.json")
    if refs is None:
        blockers.append("references not imported (`eval.py import-references`)")
    elif len(refs["references"]) != len(QIDS):
        missing = [q for q in QIDS if q not in refs["references"]]
        blockers.append(f"{len(missing)} reference(s) not imported: {missing[:10]}{'…' if len(missing) > 10 else ''}")
    adj, adj_errs = load_adjudications(paths)
    blockers += adj_errs
    import grade

    rows = []
    for qid in QIDS:
        q, d = qs[qid], paths.case(qid)
        st = read_json(d / "state.json")
        term = read_json(d / "terminal.json") or {}
        evid = read_json(d / "evidence.json") or {}
        if st is None:
            outcome, cat = "missing", "missing"
            blockers.append(f"{qid}: never executed")
        elif not st.get("outcome"):
            outcome, cat = "in_progress", "unresolved"
            blockers.append(f"{qid}: execution has no recorded outcome ({st.get('halted_reason') or 'interrupted run'})")
        else:
            outcome = st["outcome"]
            cat = "timeout" if st.get("timed_out") and outcome != "completed" else EXEC_CATEGORY.get(outcome, "unresolved")
        if st and st.get("outcome") and not evid.get("complete"):
            warnings.append(f"{qid}: evidence incomplete: {evid.get('problems') or 'not collected (`eval.py collect`)'}")
        row = {
            "question_id": qid, "assignment": q["assignment"], "behaviour_class": q["behaviour_class"],
            "chart_required": q["chart_required"], "execution_outcome": outcome, "execution_category": cat,
            "timed_out": bool(st and st.get("timed_out")), "control_requested": bool(st and st.get("control_requested")),
            "elapsed_seconds": term.get("elapsed_seconds"),
            "total_tokens": (term.get("usage") or {}).get("total_tokens"),
            "evidence_complete": bool(evid.get("complete")),
            "reference_deviations": "; ".join((refs or {}).get("references", {}).get(qid, {}).get("deviations", [])),
            "answer_path": f"runs/{paths.exp}/agent-answer/{qid}.md" if (paths.agent / f"{qid}.md").exists() else "",
            "case_path": f"runs/{paths.exp}/cases/{qid}/",
        }
        if q["assignment"] == "automated":
            g = read_json(paths.automated / f"{qid}.json")
            row.update(grade_status=None, original_label=None, label=None, adjudications="")
            if g is None:
                row["grade_status"] = "missing"
                blockers.append(f"{qid}: not graded")
            elif g["status"] == "not_submitted":
                row["grade_status"] = "not_submitted"
                if outcome == "completed":
                    blockers.append(f"{qid}: completed since its not_submitted record; re-run grade.py")
            elif g["status"] == "error":
                row["grade_status"] = "grading_error"
                blockers.append(f"{qid}: grading error ({g.get('error')}); `grade.py --retry-errors`")
            else:
                stale = (refs is not None and qid in refs["references"]
                         and g["input_sha256"] != grade.current_input_hash(paths, qid))
                row["grade_status"] = "stale" if stale else "graded"
                if stale:
                    blockers.append(f"{qid}: grade is stale (inputs changed after grading)")
                else:
                    orig = g["judgment"]["label"]
                    labels, chain = apply_adjudications(g["judgment_id"], "automated", {"label": orig}, adj, blockers, qid)
                    row.update(original_label=orig, label=labels["label"], adjudications=" ".join(chain),
                               judgment_id=g["judgment_id"])
                    if labels["label"] == "needs_review":
                        warnings.append(f"{qid}: automated judgment needs_review (recorded, unresolved)")
        else:
            r = read_json(paths.human / f"{qid}.json")
            errs = check_human(paths, qid, r)
            blockers += errs
            row.update(text_original=None, chart_original=None, overall_original=None, text=None, chart=None,
                       overall=None, adjudications="")
            if not errs:
                o = {"text": r["text_label"], "chart": r["chart_label"]}
                o["overall"] = derive_overall(o["text"], o["chart"])
                labels, chain = apply_adjudications(sha256_obj(r), "human", o, adj, blockers, qid)
                row.update(text_original=o["text"], chart_original=o["chart"], overall_original=o["overall"],
                           **labels, adjudications=" ".join(chain), judgment_id=sha256_obj(r))
        rows.append(row)
    for a in adj:
        if not a.get("_used"):
            blockers.append(f"adjudication {a['_file']} supersedes no current judgment")

    def tally(vals, n):
        t = {k: sum(v == k for v in vals) for k in LABELS}
        t["unjudged"] = n - sum(t.values())
        t["assigned"], t["pass_rate"] = n, round(t["pass"] / n, 4) if n else None
        return t

    auto = [r for r in rows if r["assignment"] == "automated"]
    human = [r for r in rows if r["assignment"] == "human"]
    automated = {
        "adjudicated": tally([r["label"] for r in auto], len(sp["automated"])),
        "original": tally([r["original_label"] for r in auto], len(sp["automated"])),
        "by_status": {s: sum(r["grade_status"] == s for r in auto)
                      for s in ("graded", "not_submitted", "grading_error", "stale", "missing")},
    }
    hum = {f"{k}_{v}": tally([r[k if v == "adjudicated" else f"{k}_original"] for r in human], len(sp["human"]))
           for k in ("text", "chart", "overall") for v in ("adjudicated", "original")}
    cats = ("completed", "execution_failure", "timeout", "infrastructure_failure", "unresolved", "missing")
    execution = {k: sum(r["execution_category"] == k for r in rows) for k in cats}
    execution["assigned"] = 50
    execution["completion_rate"] = round(execution["completed"] / 50, 4)
    times = [r["elapsed_seconds"] for r in rows if r["execution_outcome"] == "completed" and r["elapsed_seconds"] is not None]
    latency = ({"measured_cases": len(times), "median_seconds": round(statistics.median(times), 1),
                "max_seconds": round(max(times), 1)} if times else None)
    return {"experiment": exp, "cases": rows, "automated": automated, "human": hum, "execution": execution,
            "latency": latency, "references_imported": refs is not None, "blockers": blockers,
            "warnings": warnings, "adjudication_files": [a["_file"] for a in adj]}


def pct(t: dict) -> str:
    if not t["assigned"]:
        return "N/A (no assigned cases)"
    return f"{t['pass']}/{t['assigned']} = {t['pass_rate'] * 100:.1f}%"


def render_report(paths: Paths, res: dict, prov: dict, draft: bool) -> str:
    exp, a, h, e = res["experiment"], res["automated"], res["human"], res["execution"]
    manifest = read_json(paths.manifest) or {}
    devs = [d for r in manifest.get("runs", []) for d in r.get("deviations", [])]
    ref_dev = [f"{r['question_id']}: {r['reference_deviations']}" for r in res["cases"] if r["reference_deviations"]]
    L = [f"# Hermes evaluation report — {paths.exp}", ""]
    if draft:
        L += ["> **DRAFT — incomplete inputs.** Generated with `--allow-incomplete`. Denominators are",
              "> fixed; unfinished cases count as not passed. Not for publication.", ""]
    L += ["## Method", "",
          f"- 50 curated questions (q001–q050), one independent single-turn Hermes run each; evaluation date "
          f"{exp['evaluation_date']} ({exp['timezone']}).",
          f"- Split: {a['adjudicated']['assigned']} AI-graded cases; {h['overall_adjudicated']['assigned']} human cases.",
          f"- References: {exp['reference']['interface']}, requested {exp['reference']['model']} at effort "
          f"{exp['reference']['effort']}; source policy `{exp['source_policy']}`. References are model-assisted "
          "and are the designated ground truth, not proven truth.",
          f"- Automated grader: model `{exp['grader']['model']}`, reasoning effort `{exp['grader']['reasoning_effort']}`; "
          "text only, no images.",
          f"- Execution: deadline {exp['execution']['case_deadline_seconds']} s, concurrency "
          f"{exp['execution']['concurrency']}, recovery retries only, no retries to improve answers.",
          f"- Repository commit `{prov['repository'].get('git_commit')}`"
          f"{' (dirty working tree)' if prov['repository'].get('git_dirty') else ''}; corpus fingerprint "
          f"`{prov['repository']['corpus']['fingerprint'][:16]}` ({prov['repository']['corpus']['documents']} documents).",
          "", "## Results", "",
          "AI scores assess textual correctness; chart images are not evaluated.", "",
          "| Metric | Adjudicated | Original |", "|---|---|---|",
          f"| Automated strict correctness | {pct(a['adjudicated'])} | {pct(a['original'])} |",
          f"| Human text correctness | {pct(h['text_adjudicated'])} | {pct(h['text_original'])} |",
          f"| Human chart correctness | {pct(h['chart_adjudicated'])} | {pct(h['chart_original'])} |",
          f"| Human overall correctness | {pct(h['overall_adjudicated'])} | {pct(h['overall_original'])} |",
          f"| Hermes execution completion | {e['completed']}/50 = {e['completion_rate'] * 100:.1f}% | — |",
          "", "### Automated (adjudicated)", "",
          f"assigned {a['adjudicated']['assigned']} · passed {a['adjudicated']['pass']} · failed {a['adjudicated']['fail']} · needs_review "
          f"{a['adjudicated']['needs_review']} · unjudged {a['adjudicated']['unjudged']} · grade status {a['by_status']}",
          "", "### Execution outcomes", "", " · ".join(f"{k} {v}" for k, v in e.items() if k not in ("completion_rate",)), ""]
    if not h["overall_adjudicated"]["assigned"]:
        L = [line for line in L if not line.startswith("| Human ")]
    for amendment in manifest.get("protocol_amendments", []):
        L += [f"Protocol amendment ({amendment['at']}): {amendment['reason']}", ""]
    if res["latency"]:
        L += [f"Latency over {res['latency']['measured_cases']} completed cases: median "
              f"{res['latency']['median_seconds']} s, max {res['latency']['max_seconds']} s. Cost not reported: no "
              "provider cost data was recorded.", ""]
    L += ["## Cases", "", "| Case | Split | Execution | Judgment | Original | Adjudications |", "|---|---|---|---|---|---|"]
    for r in res["cases"]:
        j = r.get("label") if r["assignment"] == "automated" else f"text {r.get('text')} / chart {r.get('chart')} → {r.get('overall')}"
        o = r.get("original_label") if r["assignment"] == "automated" else r.get("overall_original")
        status = r.get("grade_status") if r["assignment"] == "automated" else ""
        L.append(f"| {r['question_id']} | {r['assignment']} | {r['execution_outcome']}{' (timeout)' if r['timed_out'] else ''} | "
                 f"{j or status or '—'} | {o or '—'} | {r['adjudications'] or '—'} |")
    L += ["", "## Limitations and deviations", "",
          "- Small, curated benchmark; results do not estimate performance over all requests.",
          "- References and automated grades are model-assisted. Informal user feedback is not a scored human evaluation.",
          "- Hermes caches are snapshots; cache presence does not establish upstream freshness, and source "
          "vintages may differ between reference and answer.",
          "- Hermes sees only data.gov.sg tools; if the reference author had wider web access, this is an "
          "asymmetric, reference-assisted evaluation rather than a controlled comparison."
          + (f" Reference internet access: {exp['reference'].get('internet_access')}." if exp['reference'].get('internet_access') is not None else ""),
          f"- Cases with incomplete evidence: {sum(not r['evidence_complete'] for r in res['cases'])}."]
    L += [f"- Run deviation: {d}" for d in devs]
    L += [f"- Reference deviation — {d}" for d in ref_dev]
    if res["adjudication_files"]:
        L += ["", "## Adjudications", ""] + [f"- `{f}`" for f in res["adjudication_files"]]
    if draft:
        L += ["", "## Unfinished inputs", ""] + [f"- {b}" for b in res["blockers"]]
    return "\n".join(L) + "\n"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--experiment", required=True)
    ap.add_argument("--allow-incomplete", action="store_true", help="write a clearly marked draft")
    a = ap.parse_args(argv)
    paths = Paths(a.experiment)
    res = collect(paths)
    if res["blockers"] and not a.allow_incomplete:
        print("\n".join(f"BLOCKER: {b}" for b in res["blockers"]))
        print("not publishing; fix the above or pass --allow-incomplete for a marked draft")
        return 1
    draft = bool(res["blockers"])
    prov = read_json(paths.frozen / "provenance.json")
    manifest = read_json(paths.manifest)
    out = {k: v for k, v in res.items() if k != "cases"}
    out["draft"] = draft
    out["provenance"] = {"frozen_hashes": manifest["frozen"], "repository": prov["repository"],
                         "stack_at_freeze": prov["stack"], "runs": manifest.get("runs", []),
                         "grader_compatibility": (read_json(paths.grades / "compatibility-check.json") or {}).get("settings")}
    write_json(paths.reports / "benchmark.json", out)
    buf = io.StringIO()
    fields = list(dict.fromkeys(k for r in res["cases"] for k in r))
    w = csv.DictWriter(buf, fieldnames=fields, lineterminator="\n")
    w.writeheader()
    w.writerows(res["cases"])
    write_text(paths.reports / "cases.csv", buf.getvalue())
    write_text(paths.reports / "report.md", render_report(paths, res, prov, draft))
    a_ = res["automated"]["adjudicated"]
    print(f"{'DRAFT ' if draft else ''}automated {pct(a_)}; execution {res['execution']['completed']}/50; "
          f"reports in runs/{paths.exp}/reports/")
    return 0


if __name__ == "__main__":
    sys.exit(main())
