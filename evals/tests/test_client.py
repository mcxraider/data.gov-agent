import httpx
import pytest

from hermes_client import Hermes, HermesError, parse_sse

SSE = (
    ": open\n\n"
    "id: 0\ndata: {\"event\": \"run.started\", \"seq\": 0}\n\n"
    ": keepalive\n\n"
    "id: 1\ndata: {\"event\": \"message.delta\",\ndata:  \"delta\": \"hi\"}\n\n"
    "id: 2\r\ndata: not json\r\n\r\n"
    "id: 7\ndata: {\"event\": \"run.completed\", \"output\": \"done\"}"
)


def client(handler):
    return Hermes("http://h", "k", transport=httpx.MockTransport(handler))


def test_parse_sse_multiline_comments_crlf_and_eof():
    frames = list(parse_sse(SSE.splitlines()))
    assert [f["id"] for f in frames] == ["0", "1", "2", "7"]
    assert frames[1]["data"] == '{"event": "message.delta",\n "delta": "hi"}'


def test_events_parses_skips_bad_frames_and_takes_seq_from_id():
    c = client(lambda r: httpx.Response(200, text=SSE, headers={"content-type": "text/event-stream"}))
    evs = list(c.events("run_1"))
    assert [e["event"] for e in evs] == ["run.started", "message.delta", "run.completed"]
    assert evs[1]["delta"] == "hi" and evs[2]["seq"] == 7


def test_events_stops_at_deadline():
    clock = iter([0, 0, 0, 100, 100, 100, 100, 100]).__next__
    c = client(lambda r: httpx.Response(200, text=SSE))
    assert len(list(c.events("run_1", until=50, clock=clock))) < 3


@pytest.mark.parametrize("status,kind", [(400, "rejected"), (401, "rejected"), (409, "conflict"), (429, "busy"),
                                         (503, "busy"), (404, "not_found"), (408, "uncertain"), (500, "uncertain"),
                                         (502, "uncertain")])
def test_create_run_classifies(status, kind):
    c = client(lambda r: httpx.Response(status, json={"error": {"code": "x"}}, headers={"Retry-After": "7"}))
    with pytest.raises(HermesError) as e:
        c.create_run("k", {"input": "q"})
    assert e.value.kind == kind and e.value.retry_after == 7.0


def test_transport_failure_is_uncertain_not_rejection():
    def boom(r):
        raise httpx.ConnectError("down")
    with pytest.raises(HermesError) as e:
        client(boom).create_run("k", {"input": "q"})
    assert e.value.kind == "uncertain"


def test_create_run_sends_key_and_reads_replay():
    seen = {}

    def h(r):
        seen["key"], seen["auth"] = r.headers["Idempotency-Key"], r.headers["Authorization"]
        return httpx.Response(202, json={"run_id": "run_9"}, headers={"Idempotency-Replayed": "true"})
    r = client(h).create_run("key-1", {"input": "q"})
    assert r == {"run_id": "run_9", "replayed": True, "body": {"run_id": "run_9"}}
    assert seen == {"key": "key-1", "auth": "Bearer k"}


def test_events_failure_is_observation_error():
    with pytest.raises(HermesError) as e:
        list(client(lambda r: httpx.Response(500)).events("run_1"))
    assert e.value.kind == "observation"
