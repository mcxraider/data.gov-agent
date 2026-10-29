"""Automated grading of all assigned automated cases against the imported Claude references.

    python evals/scripts/grade.py --experiment tap-eval-001 --check      # synthetic contract check
    python evals/scripts/grade.py --experiment tap-eval-001              # grade, resumable
    python evals/scripts/grade.py --experiment tap-eval-001 --retry-errors

The endpoint is OpenAI-compatible chat completions at $GRADER_URL (already /v1-equivalent, like
CUSTOM_URL) with $GRADER_KEY; the env var names come from the frozen experiment. The exact model
id and reasoning effort are sent as frozen and the reply must report that same model: nothing is
substituted silently. No tools are offered and no images are sent.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from pathlib import Path
from urllib.parse import urlparse

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import LABELS, Paths, now_iso, read_json, sha256_file, sha256_obj, write_json  # noqa: E402

KEYS = ("question_id", "label", "rationale", "mismatched_claims", "reference_evidence", "reference_quality_concern")
BACKOFF = (2, 5, 10)
SYNTHETIC = {
    "question_id": "q000",
    "question": "How many days are there in a leap year?",
    "shared_context": "Synthetic compatibility check; not a benchmark case.",
    "case": {"chart_required": False, "relative_time": "not_applicable", "behaviour_class": "standard",
             "acceptable_behaviour": "", "expectations": ""},
    "metric_tolerances": {},
    "reference": {"answer": "A leap year has 366 days.", "metadata": {}},
    "hermes_answer": "There are 366 days in a leap year.",
}


def frozen_case(paths: Paths, qid: str) -> dict:
    return next(q for q in read_json(paths.frozen / "questions.json")["questions"] if q["id"] == qid)


def grade_content(paths: Paths, qid: str) -> dict:
    exp = paths.frozen_experiment()
    q = frozen_case(paths, qid)
    meta = read_json(paths.claude / "references.json")["references"][qid]["metadata"]
    return {
        "question_id": qid,
        "question": q["effective_question"],
        "shared_context": exp["instructions"],
        "case": {k: q[k] for k in ("chart_required", "relative_time", "behaviour_class", "acceptable_behaviour", "expectations")},
        "metric_tolerances": exp.get("metric_tolerances") or {},
        "reference": {
            "answer": (paths.claude / f"{qid}.md").read_text(),
            "metadata": {k: meta.get(k) for k in ("model", "accessed_at", "source_coverage", "dataset_ids", "known_limitations")},
        },
        "hermes_answer": (paths.agent / f"{qid}.md").read_text(),
    }


def settings(paths: Paths) -> dict:
    g = paths.frozen_experiment()["grader"]
    return {"model": g["model"], "reasoning_effort": g["reasoning_effort"],
            "base_url_env": g["base_url_env"], "api_key_env": g["api_key_env"]}


def build_request(system: str, content: dict, s: dict) -> dict:
    return {
        "model": s["model"],
        "reasoning_effort": s["reasoning_effort"],
        "response_format": {"type": "json_object"},
        "messages": [{"role": "system", "content": system},
                     {"role": "user", "content": json.dumps(content, ensure_ascii=False, indent=1)}],
    }


def input_hash(request: dict) -> str:
    return sha256_obj(request)


def current_input_hash(paths: Paths, qid: str) -> str:
    """What a fresh grade of qid would be keyed on. A stored grade with another hash is stale."""
    return input_hash(build_request((paths.frozen / "grader.md").read_text(), grade_content(paths, qid), settings(paths)))


def parse_judgment(text: str, qid: str) -> dict:
    """Strict output contract. Raises ValueError with the reason; never repairs a verdict."""
    t = text.strip()
    m = re.fullmatch(r"```(?:json)?\s*(.*?)\s*```", t, re.S)
    if m:
        t = m.group(1)
    try:
        j = json.loads(t)
    except json.JSONDecodeError as e:
        raise ValueError(f"not JSON: {e}") from None
    if not isinstance(j, dict):
        raise ValueError("not a JSON object")
    missing = [k for k in KEYS if k not in j]
    if missing:
        raise ValueError(f"missing keys {missing}")
    if j["question_id"] != qid:
        raise ValueError(f"question_id {j['question_id']!r} != {qid!r}")
    if j["label"] not in LABELS:
        raise ValueError(f"label {j['label']!r} not in {LABELS}")
    if not (isinstance(j["rationale"], str) and j["rationale"].strip()):
        raise ValueError("rationale is empty")
    for k in ("mismatched_claims", "reference_evidence"):
        if not (isinstance(j[k], list) and all(isinstance(x, str) for x in j[k])):
            raise ValueError(f"{k} must be a list of strings")
    concern = j["reference_quality_concern"]
    if concern is not None and not (isinstance(concern, str) and concern.strip()):
        raise ValueError("reference_quality_concern must be null or a non-empty string")
    if concern and j["label"] != "needs_review":
        raise ValueError(f"reference_quality_concern set but label is {j['label']!r}; must be needs_review")
    return {k: j[k] for k in KEYS}


class Grader:
    def __init__(self, s: dict, transport: httpx.BaseTransport | None = None, sleep=time.sleep):
        url, key = os.environ.get(s["base_url_env"]), os.environ.get(s["api_key_env"])
        if not url or not key:
            raise SystemExit(f"set ${s['base_url_env']} and ${s['api_key_env']} (the grader endpoint and key)")
        self.s, self.sleep = s, sleep
        self.host = urlparse(url).netloc
        self.http = httpx.Client(base_url=url.rstrip("/"), headers={"Authorization": f"Bearer {key}"},
                                 timeout=httpx.Timeout(600.0), transport=transport)

    def call(self, request: dict) -> tuple[dict | None, list[dict]]:
        """Up to three transport retries. Returns (response json | None, attempts)."""
        attempts = []
        for i in range(len(BACKOFF) + 1):
            try:
                res = self.http.post("/chat/completions", json=request)
            except httpx.HTTPError as e:
                attempts.append({"at": now_iso(), "error": f"transport: {e}"})
            else:
                attempts.append({"at": now_iso(), "http_status": res.status_code})
                if res.is_success:
                    return res.json(), attempts
                attempts[-1]["body"] = res.text[:2000]
                if res.status_code != 429 and res.status_code < 500:
                    return None, attempts  # a 4xx is the request's fault; retrying won't help
            if i < len(BACKOFF):
                self.sleep(BACKOFF[i])
        return None, attempts

    def grade(self, qid: str, request: dict) -> dict:
        rec = {"question_id": qid, "input_sha256": input_hash(request), "graded_at": now_iso(),
               "endpoint_host": self.host, "settings": {k: self.s[k] for k in ("model", "reasoning_effort")},
               "request": request}
        raw, rec["attempts"] = self.call(request)
        rec["raw_response"] = raw
        if raw is None:
            return {**rec, "status": "error", "error": "grader endpoint failed", "judgment": None}
        rec["usage"] = raw.get("usage")
        if raw.get("model") != self.s["model"]:
            return {**rec, "status": "error", "judgment": None,
                    "error": f"endpoint reported model {raw.get('model')!r}, frozen model is {self.s['model']!r}"}
        try:
            text = raw["choices"][0]["message"]["content"]
            rec["judgment"] = parse_judgment(text, qid)
        except (KeyError, IndexError, TypeError, ValueError) as e:
            return {**rec, "status": "error", "error": f"invalid grader response: {e}", "judgment": None}
        rec["status"] = "graded"
        rec["judgment_id"] = sha256_obj({"q": qid, "in": rec["input_sha256"], "j": rec["judgment"]})
        return rec


def check(paths: Paths, grader: Grader) -> int:
    system = (paths.frozen / "grader.md").read_text()
    request = build_request(system, SYNTHETIC, grader.s)
    rec = grader.grade("q000", request)
    ok = rec["status"] == "graded" and rec["judgment"]["label"] == "pass"
    rec["passed"] = ok
    rec["prompt_sha256"] = sha256_file(paths.frozen / "grader.md")
    write_json(paths.grades / "compatibility-check.json", rec)
    print(f"compatibility check: {'PASS' if ok else 'FAIL'} ({rec.get('error') or rec['judgment']['label']})")
    return 0 if ok else 1


def run(paths: Paths, grader: Grader, retry_errors: bool = False, only: list[str] | None = None) -> int:
    chk = read_json(paths.grades / "compatibility-check.json")
    if not (chk and chk.get("passed") and chk["settings"] == {k: grader.s[k] for k in ("model", "reasoning_effort")}
            and chk.get("prompt_sha256") == sha256_file(paths.frozen / "grader.md")):
        raise SystemExit("run `grade.py --check` first: no passing compatibility check for these settings")
    if read_json(paths.claude / "references.json") is None:
        raise SystemExit("references are not imported: `eval.py import-references` first")
    system = (paths.frozen / "grader.md").read_text()
    automated = read_json(paths.frozen / "split.json")["automated"]
    from common import split
    if read_json(paths.frozen / "split.json") != split(paths.frozen_experiment()):
        raise SystemExit("frozen split does not match experiment assignments")
    stale = errors = 0
    for qid in only or automated:
        if qid not in automated:
            raise SystemExit(f"{qid} is not an automated case")
        out = paths.automated / f"{qid}.json"
        prev = read_json(out)
        st = read_json(paths.case(qid) / "state.json") or {}
        if st.get("outcome") != "completed" or not (paths.agent / f"{qid}.md").exists():
            # Retained in the denominator with its execution state; never graded as an answer.
            if not prev or prev.get("status") == "not_submitted":
                write_json(out, {"question_id": qid, "status": "not_submitted", "execution_outcome": st.get("outcome")})
            print(f"{qid}: not submitted (execution {st.get('outcome')})")
            continue
        if qid not in read_json(paths.claude / "references.json")["references"]:
            print(f"{qid}: no imported reference yet; skipped")
            continue
        request = build_request(system, grade_content(paths, qid), grader.s)
        h = input_hash(request)
        if prev and prev.get("status") == "graded":
            if prev["input_sha256"] == h:
                continue
            stale += 1
            print(f"{qid}: STALE grade (inputs changed since grading); not overwritten")
            continue
        if prev and prev.get("status") == "error" and not retry_errors:
            errors += 1
            print(f"{qid}: grading error kept ({prev.get('error')}); --retry-errors to retry")
            continue
        rec = grader.grade(qid, request)
        if prev and prev.get("status") == "error":
            rec["history"] = [*(prev.get("history") or []), {k: v for k, v in prev.items() if k != "history"}]
            rec["recovery"] = "explicit --retry-errors"
        write_json(out, rec)
        errors += rec["status"] == "error"
        print(f"{qid}: {rec['status']} {rec['judgment']['label'] if rec.get('judgment') else rec.get('error')}")
    print(f"done: {errors} grading error(s), {stale} stale")
    return 1 if (errors or stale) else 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--experiment", required=True)
    ap.add_argument("--check", action="store_true", help="synthetic request/response contract check only")
    ap.add_argument("--retry-errors", action="store_true", help="recorded recovery for grading errors")
    ap.add_argument("--only", nargs="*")
    a = ap.parse_args(argv)
    paths = Paths(a.experiment)
    grader = Grader(settings(paths))
    return check(paths, grader) if a.check else run(paths, grader, a.retry_errors, a.only)


if __name__ == "__main__":
    sys.exit(main())
