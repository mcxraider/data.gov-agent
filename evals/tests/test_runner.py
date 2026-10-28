import json

import pytest

import common as c
from hermes_client import HermesError
from run_hermes import Runner


class Clock:
    def __init__(self):
        self.t = 1_000_000.0

    def __call__(self):
        return self.t

    def sleep(self, s):
        self.t += s


class Fake:
    """Scripted gateway. `admits`: list of exceptions or None (=admit). `streams`: list of event
    lists, one per events() call (an Exception entry raises). `statuses`: list of status dicts."""

    def __init__(self, paths, admits=(None,), streams=(), statuses=(), clock=None):
        self.paths, self.admits, self.streams = paths, list(admits), list(streams)
        self.statuses, self.clock = statuses if callable(statuses) else list(statuses), clock
        self.creates, self.stops, self.keys, self.payloads = 0, 0, set(), []

    def create_run(self, key, payload):
        # The request record must be on disk before any dispatch.
        req = c.read_json(self.paths.case("q001") / "request.json")
        assert req and req["idempotency_key"] == key and req["payload"] == payload
        self.creates += 1
        self.keys.add(key)
        self.payloads.append(payload)
        a = self.admits.pop(0) if self.admits else None
        if a:
            raise a
        return {"run_id": "run_1", "replayed": self.creates > 1, "body": {}}

    def events(self, run_id, until=None, clock=None):
        s = self.streams.pop(0) if self.streams else []
        for e in s:
            if isinstance(e, Exception):
                raise e
            if self.clock and "advance" in e:
                self.clock.t += e.pop("advance")
            yield e

    def status(self, run_id):
        if callable(self.statuses):
            return self.statuses(self)
        s = self.statuses.pop(0) if self.statuses else {"status": "running"}
        if isinstance(s, Exception):
            raise s
        return s

    def stop(self, run_id):
        self.stops += 1


def done(seq=3, status="completed", output="The answer d_" + "a" * 32):
    return {"event": f"run.{status}", "seq": seq, "output": output, "usage": {"total_tokens": 10}}


def runner(paths, fake, clock):
    return Runner(paths, fake, clock=clock, sleep=clock.sleep)


def state(paths, q="q001"):
    return c.read_json(paths.case(q) / "state.json")


def test_happy_path_saves_terminal_then_answer(frozen):
    clk = Clock()
    f = Fake(frozen, streams=[[{"event": "run.started", "seq": 0}, {"event": "message.delta", "seq": 1, "delta": "x"}, done()]])
    assert runner(frozen, f, clk).run_case("q001") == "done"
    st = state(frozen)
    assert st["outcome"] == "completed" and st["run_id"] == "run_1"
    assert c.read_json(frozen.case("q001") / "terminal.json")["usage"] == {"total_tokens": 10}
    assert (frozen.agent / "q001.md").read_text().startswith("The answer")
    assert len(c.read_jsonl(frozen.case("q001") / "events.jsonl")) == 3
    req = c.read_json(frozen.case("q001") / "request.json")
    assert req["payload"]["instructions"] == frozen.frozen_experiment()["instructions"]
    assert set(req["payload"]) == {"input", "instructions", "session_id"}


def test_lost_acceptance_retries_same_key_and_payload(frozen):
    clk = Clock()
    lost = HermesError("uncertain", 0, "unreachable", "boom")
    f = Fake(frozen, admits=[lost, lost, None], streams=[[done()]])
    assert runner(frozen, f, clk).run_case("q001") == "done"
    assert f.creates == 3 and len(f.keys) == 1 and f.payloads[0] == f.payloads[2]
    assert clk.t == 1_000_000 + 2 + 5


def test_uncertain_admission_halts_then_resumes_with_the_same_key(frozen):
    clk = Clock()
    lost = HermesError("uncertain", 0, "unreachable", "boom")
    f = Fake(frozen, admits=[lost] * 4)
    assert runner(frozen, f, clk).run_case("q001") == "halt"
    assert state(frozen)["admission"] == "uncertain" and not state(frozen)["outcome"]
    key = next(iter(f.keys))
    f2 = Fake(frozen, streams=[[done()]])
    assert runner(frozen, f2, clk).run_case("q001") == "done"
    assert f2.keys == {key}


def test_retry_after_is_honoured(frozen):
    clk = Clock()
    f = Fake(frozen, admits=[HermesError("busy", 429, "busy", "busy", retry_after=30), None], streams=[[done()]])
    runner(frozen, f, clk).run_case("q001")
    assert clk.t == 1_000_000 + 30


def test_busy_exhausted_is_not_admitted_and_continues(frozen):
    clk = Clock()
    f = Fake(frozen, admits=[HermesError("busy", 503, "draining", "busy")] * 4)
    assert runner(frozen, f, clk).run_case("q001") == "done"
    assert state(frozen)["outcome"] == "not_admitted"


def test_definitive_rejection_is_final(frozen):
    f = Fake(frozen, admits=[HermesError("rejected", 400, "bad", "bad")])
    assert runner(frozen, f, Clock()).run_case("q001") == "done"
    assert state(frozen)["outcome"] == "not_admitted" and f.creates == 1


def test_completed_case_is_never_dispatched_again(frozen):
    clk = Clock()
    runner(frozen, Fake(frozen, streams=[[done()]]), clk).run_case("q001")
    f = Fake(frozen)
    assert runner(frozen, f, clk).run_case("q001") == "done"
    assert f.creates == 0


def test_eof_without_terminal_reconciles_by_status(frozen):
    clk = Clock()
    f = Fake(frozen, streams=[[{"event": "run.started", "seq": 0}]],
             statuses=[{"status": "completed", "output": "from status"}])
    assert runner(frozen, f, clk).run_case("q001") == "done"
    t = c.read_json(frozen.case("q001") / "terminal.json")
    assert t["source"] == "status" and t["output"] == "from status"


def test_reconnect_replay_is_deduplicated(frozen):
    clk = Clock()
    e0, e1 = {"event": "message.delta", "seq": 0, "delta": "a"}, {"event": "message.delta", "seq": 1, "delta": "b"}
    f = Fake(frozen, streams=[[e0, HermesError("observation", 0, "stream", "x")], [dict(e0), e1, done(2)]],
             statuses=[{"status": "running"}])
    runner(frozen, f, clk).run_case("q001")
    assert [e["seq"] for e in c.read_jsonl(frozen.case("q001") / "events.jsonl")] == [0, 1, 2]


def test_unknown_is_not_completion_and_ends_unresolved(frozen):
    clk = Clock()
    f = Fake(frozen, streams=[[]] * 1000, statuses=[{"status": "unknown"}] * 1000)
    assert runner(frozen, f, clk).run_case("q001") == "done"
    st = state(frozen)
    assert st["outcome"] == "unknown" and st["timed_out"] and f.stops == 1
    assert not (frozen.agent / "q001.md").exists()


def test_deadline_stops_and_records_cancel_separately(frozen):
    clk = Clock()
    f = Fake(frozen, streams=[[]] * 1000, statuses=lambda f: {"status": "cancelled" if f.stops else "running"})
    assert runner(frozen, f, clk).run_case("q001") == "done"
    st = state(frozen)
    assert st["timed_out"] and st["outcome"] == "cancelled" and f.stops == 1


def test_still_running_after_stop_halts_collection(frozen):
    clk = Clock()
    f = Fake(frozen, streams=[[]] * 1000, statuses=[{"status": "running"}] * 1000)
    r = runner(frozen, f, clk)
    assert r.run_case("q001") == "halt"
    assert "may be active" in state(frozen)["halted_reason"]
    code = r.run(["q001", "q002"])
    assert code == 3 and not frozen.case("q002").exists()


def test_interactive_control_is_stopped_not_answered(frozen):
    clk = Clock()
    f = Fake(frozen, streams=[[{"event": "clarification.request", "seq": 0}, done(1, "cancelled", "")]])
    runner(frozen, f, clk).run_case("q001")
    st = state(frozen)
    assert st["control_requested"] and f.stops == 1 and st["outcome"] == "cancelled"


def test_expired_retention_is_never_replayed(frozen):
    clk = Clock()
    lost = HermesError("uncertain", 0, "unreachable", "boom")
    runner(frozen, Fake(frozen, admits=[lost] * 4), clk).run_case("q001")
    clk.t += 24 * 3600
    f = Fake(frozen)
    assert runner(frozen, f, clk).run_case("q001") == "done"
    assert f.creates == 0 and state(frozen)["outcome"] == "admission_expired"


def test_tampered_request_payload_refuses(frozen):
    clk = Clock()
    lost = HermesError("uncertain", 0, "unreachable", "boom")
    runner(frozen, Fake(frozen, admits=[lost] * 4), clk).run_case("q001")
    p = frozen.case("q001") / "request.json"
    req = json.loads(p.read_text())
    req["payload"]["input"] = "different"
    p.write_text(json.dumps(req))
    with pytest.raises(SystemExit, match="no longer matches"):
        runner(frozen, Fake(frozen), clk).run_case("q001")


def test_exclusive_lock(frozen):
    with c.exclusive_lock(frozen.run / ".runner.lock"):
        with pytest.raises(SystemExit, match="another runner"):
            with c.exclusive_lock(frozen.run / ".runner.lock"):
                pass
