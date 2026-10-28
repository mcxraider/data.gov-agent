"""Collect one Hermes answer per frozen question. Runs inside the `evals` compose service.

Durable and resumable, following the rules web/app/runStore.ts follows:
  * request.json (payload + Idempotency-Key) is fsynced BEFORE the first POST /v1/runs;
  * a lost acceptance is recovered by replaying that exact key and payload, never a new key;
  * a terminal snapshot is saved before the answer is written; EOF and `unknown` are not success;
  * a case with an outcome is never dispatched again — no retries to improve an answer.

    python scripts/run_hermes.py --experiment tap-eval-001 [--only q001 ...] [--smoke]

Exit codes: 0 all requested cases have an outcome, 3 halted (a prior execution may still be
active, or an admission is uncertain), 2 the gateway is not ready.
"""
from __future__ import annotations

import argparse
import sys
import time
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (TERMINAL, Paths, append_jsonl, exclusive_lock, now_iso, read_json,  # noqa: E402
                    read_jsonl, sha256_obj, write_json, write_text)
from hermes_client import Hermes, HermesError  # noqa: E402

TERMINAL_EVENTS = {f"run.{s}" for s in TERMINAL}
CONTROL_EVENTS = {"approval.request", "clarification.request"}
REQUIRED_FEATURES = ("run_submission", "run_status", "run_events_sse", "run_stop")


def preflight(client: Hermes) -> list[str]:
    """Same gate as services/hermes/preflight.sh --quick, minus the startup marker."""
    problems = []
    try:
        h = client.health()
        bad = {k: v for k, v in ((h.get("readiness") or {}).get("checks") or {}).items() if v.get("status") != "ok"}
        if h.get("status") != "ok" or bad:
            problems.append(f"readiness {h.get('status')}: {bad}")
    except HermesError as e:
        problems.append(f"/health/detailed: {e}")
    try:
        f = client.capabilities().get("features") or {}
        problems += [f"missing capability {k}" for k in REQUIRED_FEATURES if not f.get(k)]
        idem = f.get("runs_idempotency") or {}
        if not (idem.get("supported") and idem.get("durable")):
            problems.append("runs_idempotency must be supported and durable for safe recovery")
    except HermesError as e:
        problems.append(f"/v1/capabilities: {e}")
    return problems


def needs_control(s: dict) -> bool:
    if s.get("last_event") in CONTROL_EVENTS:
        return True
    return any(isinstance(c, dict) and c.get("kind") in ("approval", "clarify", "clarification")
               for c in s.get("pending_controls") or [])


class Runner:
    def __init__(self, paths: Paths, client: Hermes, *, smoke: bool = False, clock=time.time, sleep=time.sleep):
        self.paths, self.client, self.clock, self.sleep = paths, client, clock, sleep
        frozen = paths.frozen_experiment()
        self.ex = frozen["execution"]
        self.instructions = frozen["instructions"]
        self.questions = {q["id"]: q for q in read_json(paths.frozen / "questions.json")["questions"]}
        self.cases = paths.run / "smoke" if smoke else paths.cases
        self.smoke = smoke

    # -- persistence -------------------------------------------------------------------------
    def _dir(self, qid: str) -> Path:
        return self.cases / qid

    def _save(self, qid: str, st: dict) -> None:
        st["updated_at"] = now_iso()
        write_json(self._dir(qid) / "state.json", st)

    def _attempt(self, st: dict, what: str, **kw) -> None:
        st.setdefault("attempts", []).append({"at": now_iso(), "what": what, **kw})

    def reserve(self, qid: str) -> tuple[dict, dict]:
        """request.json is written once and never rewritten; state.json is derived from it."""
        d = self._dir(qid)
        req = read_json(d / "request.json")
        if req is None:
            q = self.questions[qid]
            req = {
                "question_id": qid,
                "session_id": f"eval-{uuid.uuid4()}",  # fresh, independent session per question
                "idempotency_key": f"eval:{self.paths.exp}:{qid}:{uuid.uuid4()}",
                "created_at": now_iso(),
                "created_epoch": self.clock(),
                "payload": {"input": q["effective_question"], "instructions": self.instructions},
            }
            req["payload"]["session_id"] = req["session_id"]
            req["payload_sha256"] = sha256_obj(req["payload"])
            write_json(d / "request.json", req)  # fsynced before any dispatch
        st = read_json(d / "state.json") or {
            "question_id": qid, "session_id": req["session_id"], "admission": "reserved",
            "run_id": None, "outcome": None, "timed_out": False, "stop_requested": False,
            "control_requested": False, "first_dispatch_epoch": None, "deadline_epoch": None,
        }
        if sha256_obj(req["payload"]) != req["payload_sha256"]:
            raise SystemExit(f"{qid}: request.json payload no longer matches its recorded hash")
        return req, st

    # -- one case ----------------------------------------------------------------------------
    def run_case(self, qid: str) -> str:
        """Returns "done" (the case has an outcome) or "halt" (stop the whole run)."""
        req, st = self.reserve(qid)
        if st.get("outcome"):
            return "done"
        if not st.get("run_id"):
            r = self._admit(qid, req, st)
            if r != "admitted":
                return r
        if st.get("timed_out") or self.clock() >= st["deadline_epoch"]:
            return self._timeout(qid, st)
        return self._observe(qid, st)

    def _admit(self, qid: str, req: dict, st: dict) -> str:
        retention = self.ex["ledger_retention_hours"] * 3600
        delays = list(self.ex["recovery_backoff_seconds"])
        if st["first_dispatch_epoch"] is None:
            st["first_dispatch_epoch"] = self.clock()
            st["deadline_epoch"] = st["first_dispatch_epoch"] + self.ex["case_deadline_seconds"]
            st["first_dispatch_at"] = now_iso()
        last = None
        for i in range(len(delays) + 1):
            # Past Hermes' key retention the "exact retry" would be a brand-new admission, and
            # could run an analysis that already completed a second time.
            if self.clock() - req["created_epoch"] > retention:
                st.update(admission="expired", outcome="admission_expired")
                self._attempt(st, "admission", result="retention window passed; not replayed")
                self._save(qid, st)
                return "done"
            try:
                r = self.client.create_run(req["idempotency_key"], req["payload"])
            except HermesError as e:
                last = e
                self._attempt(st, "admission", kind=e.kind, status=e.status, code=e.code)
                if e.kind in ("rejected", "conflict"):
                    st.update(admission="rejected", outcome="not_admitted", error=str(e))
                    self._save(qid, st)
                    return "done"
                st["admission"] = "uncertain" if e.kind == "uncertain" else "busy"
                self._save(qid, st)
                if i < len(delays):
                    self.sleep(max(delays[i], e.retry_after or 0))
                continue
            st.update(run_id=r["run_id"], admission="admitted", replayed=r["replayed"])
            self._attempt(st, "admission", result="admitted", replayed=r["replayed"])
            self._save(qid, st)  # the run mapping is persisted before anything else happens
            return "admitted"
        if last is not None and last.kind == "busy":
            # Hermes keeps no reservation for a busy refusal, so nothing is executing.
            st.update(admission="busy_exhausted", outcome="not_admitted", error=str(last))
            self._save(qid, st)
            return "done"
        st["halted_reason"] = f"admission uncertain after {len(delays) + 1} attempts: {last}"
        self._save(qid, st)
        return "halt"

    def _observe(self, qid: str, st: dict) -> str:
        events_path = self._dir(qid) / "events.jsonl"
        while True:
            seen = max((e["seq"] for e in read_jsonl(events_path) if isinstance(e.get("seq"), int)), default=-1)
            try:
                for ev in self.client.events(st["run_id"], until=st["deadline_epoch"], clock=self.clock):
                    if isinstance(ev.get("seq"), int):
                        if ev["seq"] <= seen:
                            continue  # replayed on reconnect
                        seen = ev["seq"]
                    append_jsonl(events_path, [{"received_at": now_iso(), **ev}])
                    if ev["event"] in TERMINAL_EVENTS:
                        return self._terminal(qid, st, ev["event"][4:], ev, "event")
                    if ev["event"] in CONTROL_EVENTS:
                        self._control(qid, st)
            except HermesError as e:
                self._attempt(st, "observe", kind=e.kind, status=e.status)
                self._save(qid, st)
            if self.clock() >= st["deadline_epoch"]:
                return self._timeout(qid, st)
            # EOF or a broken stream: the canonical status decides, not the stream.
            s = self._status(qid, st)
            if s and s.get("status") in TERMINAL:
                return self._terminal(qid, st, s["status"], s, "status")
            if s and needs_control(s):
                self._control(qid, st)
            self.sleep(self.ex["poll_seconds"])

    def _status(self, qid: str, st: dict) -> dict | None:
        try:
            s = self.client.status(st["run_id"])
        except HermesError as e:
            self._attempt(st, "status", kind=e.kind, status=e.status)
            st["status"] = "lookup_expired" if e.kind == "not_found" else st.get("status")
            self._save(qid, st)
            return None
        st["status"] = s.get("status")
        self._save(qid, st)
        return s

    def _control(self, qid: str, st: dict) -> None:
        """An interactive clarification/approval is recorded and stopped, never answered."""
        if st.get("control_requested"):
            return
        st["control_requested"] = True
        self._stop(qid, st, "interactive control requested")

    def _stop(self, qid: str, st: dict, why: str) -> None:
        st["stop_requested"] = True
        try:
            self.client.stop(st["run_id"])
            self._attempt(st, "stop", reason=why, result="requested")
        except HermesError as e:
            self._attempt(st, "stop", reason=why, kind=e.kind, status=e.status)
        self._save(qid, st)

    def _timeout(self, qid: str, st: dict) -> str:
        """Deadline: Stop, then up to stop_grace_seconds of polling. Timeout is recorded apart
        from the terminal status. If the run may still be active, halt the whole collection."""
        st["timed_out"] = True
        self._stop(qid, st, "case deadline")
        end = self.clock() + self.ex["stop_grace_seconds"]
        while True:
            s = self._status(qid, st)
            if s and s.get("status") in TERMINAL:
                return self._terminal(qid, st, s["status"], s, "status")
            if self.clock() >= end:
                break
            self.sleep(self.ex["poll_seconds"])
        if st.get("status") in ("unknown", "lookup_expired"):
            # Hermes no longer tracks it as executing; unresolved, retained in the denominator.
            st["outcome"] = st["status"]
            self._save(qid, st)
            return "done"
        st["halted_reason"] = f"timed out and still {st.get('status')!r} after Stop; may be active"
        self._save(qid, st)
        return "halt"

    def _terminal(self, qid: str, st: dict, status: str, src: dict, source: str) -> str:
        d = self._dir(qid)
        terminal = {
            "status": status, "source": source, "saved_at": now_iso(),
            "output": src.get("output") if isinstance(src.get("output"), str) else None,
            "error": src.get("error"), "partial": src.get("partial"),
            "usage": src.get("usage"), "runtime": src.get("runtime"),
            "elapsed_seconds": round(self.clock() - st["first_dispatch_epoch"], 3),
            "raw": src,
        }
        if source == "event":
            try:  # best effort: the canonical projection alongside the event
                terminal["status_snapshot"] = self.client.status(st["run_id"])
            except HermesError as e:
                terminal["status_snapshot_error"] = str(e)
        if not terminal["output"] and isinstance(terminal.get("status_snapshot"), dict):
            terminal["output"] = terminal["status_snapshot"].get("output")
        write_json(d / "terminal.json", terminal)  # saved before anything is presented
        st.update(outcome=status, status=status, halted_reason=None)
        self._save(qid, st)
        if status == "completed" and terminal["output"] and not self.smoke:
            write_text(self.paths.agent / f"{qid}.md", terminal["output"])  # handoff copy: eval.py collect
        elif status == "completed" and terminal["output"]:
            write_text(d / "answer.md", terminal["output"])
        return "done"

    def run(self, qids: list[str]) -> int:
        with exclusive_lock(self.paths.run / ".runner.lock"):
            for qid in qids:
                print(f"{qid}: running", flush=True)
                r = self.run_case(qid)
                st = read_json(self._dir(qid) / "state.json") or {}
                print(f"{qid}: {r} outcome={st.get('outcome')} timed_out={st.get('timed_out')}", flush=True)
                if r == "halt":
                    print(f"HALT at {qid}: {st.get('halted_reason')}", file=sys.stderr)
                    return 3
        return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--experiment", required=True)
    ap.add_argument("--only", nargs="*", help="question ids, in the order given")
    ap.add_argument("--smoke", action="store_true", help="write under runs/<exp>/smoke; never benchmarked")
    a = ap.parse_args(argv)
    paths = Paths(a.experiment)
    client = Hermes()
    problems = preflight(client)
    if problems:
        print("gateway not ready:\n  " + "\n  ".join(problems), file=sys.stderr)
        return 2
    runner = Runner(paths, client, smoke=a.smoke)
    qids = a.only or list(runner.questions)
    unknown = [q for q in qids if q not in runner.questions]
    if unknown:
        raise SystemExit(f"unknown question ids: {unknown}")
    return runner.run(qids)


if __name__ == "__main__":
    sys.exit(main())
