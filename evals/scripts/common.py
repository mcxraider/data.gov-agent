"""Shared paths, atomic I/O, hashing, placeholders and stage validation for the eval pipeline.

Everything that writes experiment state goes through `write_json`/`write_text`: a temp file in the
same directory, fsync, then os.replace, so a crash leaves the old snapshot or the new one, never
half of either.
"""
from __future__ import annotations

import contextlib
import fcntl
import hashlib
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(os.environ.get("EVALS_ROOT", Path(__file__).resolve().parents[1]))
QIDS = [f"q{i:03d}" for i in range(1, 51)]
LABELS = ("pass", "fail", "needs_review")
HUMAN_COUNT = 5
SGT = ZoneInfo("Asia/Singapore")

# A Markdown placeholder carries this marker; a structured one carries status "pending" or nulls.
MARKER = "EVAL-PLACEHOLDER"
BEHAVIOUR_CLASSES = ("standard", "ambiguous", "unavailable_data", "forecasting", "real_time")
# A Hermes run status that ends execution. `unknown` is deliberately absent: it is unresolved.
TERMINAL = ("completed", "failed", "cancelled", "interrupted")


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def canonical(obj) -> bytes:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def sha256_obj(obj) -> str:
    return sha256_bytes(canonical(obj))


def sha256_file(path: Path) -> str | None:
    try:
        return sha256_bytes(Path(path).read_bytes())
    except FileNotFoundError:
        return None


def _replace(path: Path, data: bytes) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    with open(tmp, "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def write_json(path: Path, obj) -> None:
    _replace(path, (json.dumps(obj, indent=2, ensure_ascii=False) + "\n").encode())


def write_text(path: Path, text: str) -> None:
    _replace(path, text.encode())


def write_new_json(path: Path, obj) -> bool:
    """Write only if absent. Returns False (and leaves the file alone) when it exists."""
    if Path(path).exists():
        return False
    write_json(path, obj)
    return True


def read_json(path: Path, default=None):
    try:
        return json.loads(Path(path).read_text())
    except FileNotFoundError:
        return default


def append_jsonl(path: Path, records: list[dict]) -> None:
    if not records:
        return
    with open(path, "a", encoding="utf-8") as f:
        for r in records:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
        f.flush()
        os.fsync(f.fileno())


def read_jsonl(path: Path) -> list[dict]:
    try:
        lines = Path(path).read_text().splitlines()
    except FileNotFoundError:
        return []
    out = []
    for line in lines:
        try:
            out.append(json.loads(line))
        except json.JSONDecodeError:
            break  # a torn last line from a crash mid-append; everything before it is intact
    return out


def is_placeholder_text(text: str | None) -> bool:
    return text is None or not text.strip() or MARKER in text


def pending(obj) -> bool:
    return not isinstance(obj, dict) or obj.get("status") != "complete"


class Paths:
    def __init__(self, experiment: str, root: Path | None = None):
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,62}", experiment):
            raise SystemExit(f"bad experiment id {experiment!r}: lowercase letters, digits, dashes")
        self.exp = experiment
        self.root = Path(root or ROOT)
        self.questions = self.root / "data" / "questions.json"
        self.templates = self.root / "templates"
        self.grader_prompt = self.root / "prompts" / "grader.md"
        self.methodology = self.root / "methodology.md"
        self.inputs = self.root / "inputs" / experiment
        self.config = self.inputs / "experiment.json"
        self.overrides = self.inputs / "question-overrides.json"
        self.ref_meta = self.inputs / "claude-metadata.json"
        self.checklist = self.inputs / "CHECKLIST.md"
        self.claude_handoff = self.root / "claude-answer"
        self.agent_handoff = self.root / "agent-answer"
        self.run = self.root / "runs" / experiment
        self.manifest = self.run / "manifest.json"
        self.frozen = self.run / "frozen"
        self.cases = self.run / "cases"
        self.claude = self.run / "claude-answer"
        self.agent = self.run / "agent-answer"
        self.reports = self.run / "reports"
        self.grades = self.root / "grades" / experiment
        self.automated = self.grades / "automated"
        self.human = self.grades / "human"
        self.adjudications = self.grades / "adjudications"

    def case(self, qid: str) -> Path:
        return self.cases / qid

    def frozen_experiment(self) -> dict:
        data = read_json(self.frozen / "experiment.json")
        if data is None:
            raise SystemExit(f"{self.exp} is not frozen: run `eval.py freeze --experiment {self.exp}`")
        return data


@contextlib.contextmanager
def exclusive_lock(path: Path):
    """One runner per experiment. Raises SystemExit if another process holds it."""
    path.parent.mkdir(parents=True, exist_ok=True)
    f = open(path, "w")
    try:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit(f"{path} is held by another runner; refusing to dispatch the same cases twice")
        f.write(str(os.getpid()))
        f.flush()
        yield
    finally:
        f.close()


def load_questions(paths: Paths) -> dict[str, str]:
    data = read_json(paths.questions)
    qs = {q["id"]: q["question"] for q in data["questions"]}
    if list(qs) != QIDS:
        raise SystemExit(f"{paths.questions} must hold exactly q001..q050 in order")
    return qs


def effective_question(o: dict) -> str:
    text = (o.get("revised_question") or "").strip()
    extra = (o.get("added_instructions") or "").strip()
    return f"{text}\n\n{extra}" if extra else text


def build_instructions(config: dict) -> str:
    """The shared, frozen context every question receives. Mirrors web/app/runStore.ts userContext."""
    p = config.get("profile") or {}
    lines = []
    if p.get("role"):
        lines.append(f"Their role: {p['role']}.")
    if p.get("constituency"):
        lines.append(f"Their constituency: {p['constituency']}.")
    if p.get("instructions"):
        lines.append(f"Their preferences: {p['instructions']}")
    lines.append(f"Today's date is {config['evaluation_date']} ({config['timezone']}).")
    return "\n".join(lines)


def human_ids(config: dict) -> list[str]:
    return [i for i in (config.get("human_case_ids") or []) if i]


def validate_preparation(paths: Paths) -> list[str]:
    """Every reason the experiment cannot be frozen. Empty list means ready."""
    errs: list[str] = []
    cfg = read_json(paths.config)
    ov = read_json(paths.overrides)
    if cfg is None or ov is None:
        return [f"missing inputs: run `eval.py init --experiment {paths.exp}`"]
    if cfg.get("experiment_id") != paths.exp:
        errs.append(f"experiment.json experiment_id must be {paths.exp!r}")
    if cfg.get("status") != "complete":
        errs.append("experiment.json status is not 'complete'")
    date = cfg.get("evaluation_date")
    try:
        datetime.strptime(str(date), "%Y-%m-%d")
    except ValueError:
        errs.append("experiment.json evaluation_date must be YYYY-MM-DD")
    if cfg.get("timezone") != "Asia/Singapore":
        errs.append("experiment.json timezone must be Asia/Singapore")
    prof = cfg.get("profile") or {}
    if not (isinstance(prof.get("role"), str) and prof["role"].strip()):
        errs.append("profile.role is empty")
    if cfg.get("source_policy") not in ("official_only", "wider_web"):
        errs.append("source_policy must be 'official_only' or 'wider_web'")
    for section, keys in (("grader", ("model", "reasoning_effort")), ("reference", ("model", "effort"))):
        for k in keys:
            if not (cfg.get(section) or {}).get(k):
                errs.append(f"{section}.{k} is empty")
    if not isinstance(cfg.get("metric_tolerances"), dict):
        errs.append("metric_tolerances must be an object ({} if none)")

    raw = cfg.get("human_case_ids") or []
    hids = human_ids(cfg)
    if raw != [] and (len(raw) != HUMAN_COUNT or len(hids) != HUMAN_COUNT or len(set(hids)) != HUMAN_COUNT):
        errs.append(f"human_case_ids must be empty (all-AI) or {HUMAN_COUNT} unique ids (got {raw})")
    if any(h not in QIDS for h in hids):
        errs.append(f"human_case_ids has unknown ids: {[h for h in hids if h not in QIDS]}")

    rows = ov.get("questions") if isinstance(ov, dict) else None
    ids = [r.get("id") for r in rows or []]
    if ids != QIDS:
        dup = sorted({i for i in ids if ids.count(i) > 1})
        errs.append(f"question-overrides must list q001..q050 once each, in order (duplicates: {dup})")
        return errs
    originals = load_questions(paths)
    for r in rows:
        q = r["id"]
        if r.get("original_question") != originals[q]:
            errs.append(f"{q}: original_question was edited; it must stay the source wording")
        if not (r.get("revised_question") or "").strip():
            errs.append(f"{q}: revised_question is empty")
        if MARKER in effective_question(r):
            errs.append(f"{q}: still contains {MARKER}")
        if not isinstance(r.get("chart_required"), bool):
            errs.append(f"{q}: chart_required must be true/false")
        elif q in hids and not r["chart_required"]:
            errs.append(f"{q}: is a human (chart) case but chart_required is false")
        if not (isinstance(r.get("relative_time"), str) and r["relative_time"].strip()):
            errs.append(f"{q}: relative_time must be an interpretation or 'not_applicable'")
        bc = r.get("behaviour_class")
        if bc not in BEHAVIOUR_CLASSES:
            errs.append(f"{q}: behaviour_class must be one of {BEHAVIOUR_CLASSES}")
        elif bc != "standard" and not (r.get("acceptable_behaviour") or "").strip():
            errs.append(f"{q}: behaviour_class {bc} needs acceptable_behaviour notes")
    return errs


def split(config: dict) -> dict[str, list[str]]:
    hids = set(human_ids(config))
    return {"automated": [q for q in QIDS if q not in hids], "human": [q for q in QIDS if q in hids]}
