"""Evaluation-only client for the Hermes Runs API.

Mirrors web/app/hermes.ts (protocol, error normalization) and web/app/sse.ts (framing). The
production adapter is unchanged; this exists so the eval runner can live in Python inside the
private compose network. Nothing here ever publishes the bearer key or writes it to disk.
"""
from __future__ import annotations

import json
import os
import time
from collections.abc import Iterable, Iterator

import httpx

DEFAULT_URL = "http://hermes-api:8642"


class HermesError(Exception):
    """kind is one of:
    rejected     Hermes answered and admitted nothing (4xx other than 408/409/429).
    busy         429/503: no reservation now; the same payload may be admitted later.
    conflict     409: the key exists with a different payload. Impossible with a frozen payload.
    uncertain    transport failure or 5xx on admission: the run may well be executing.
    not_found    404 on a lookup: the run is unknown to Hermes or its retention expired.
    observation  the event stream failed; says nothing about execution.
    """

    def __init__(self, kind: str, status: int, code: str, message: str, retry_after: float | None = None):
        super().__init__(message)
        self.kind, self.status, self.code, self.retry_after = kind, status, code, retry_after


def classify(status: int) -> str:
    if status in (429, 503):
        return "busy"
    if status == 409:
        return "conflict"
    if status == 404:
        return "not_found"
    if 400 <= status < 500 and status != 408:
        return "rejected"
    return "uncertain"


def _retry_after(res: httpx.Response) -> float | None:
    try:
        return float(res.headers.get("Retry-After", ""))
    except ValueError:
        return None  # an HTTP-date Retry-After is legal but Hermes doesn't send one


def parse_sse(lines: Iterable[str]) -> Iterator[dict]:
    """SSE frames -> {"id": str|None, "data": str}. Comments (`: keepalive`) are dropped; multiple
    data lines join with \\n; a frame ends at a blank line or EOF. Same rules as web/app/sse.ts."""
    fid, data = None, []
    for line in lines:
        line = line.rstrip("\r\n")
        if not line:
            if data:
                yield {"id": fid, "data": "\n".join(data)}
            fid, data = None, []
            continue
        if line.startswith(":"):
            continue
        field, _, value = line.partition(":")
        value = value[1:] if value.startswith(" ") else value
        if field == "data":
            data.append(value)
        elif field == "id":
            fid = value
    if data:
        yield {"id": fid, "data": "\n".join(data)}


def frame_event(frame: dict) -> dict | None:
    try:
        payload = json.loads(frame["data"])
    except json.JSONDecodeError:
        return None
    if not isinstance(payload, dict) or not isinstance(payload.get("event"), str):
        return None
    seq = payload.get("seq")
    if not isinstance(seq, int):
        try:
            seq = int(frame.get("id"))
        except (TypeError, ValueError):
            seq = None
    return {**payload, "seq": seq}


class Hermes:
    def __init__(self, base_url: str | None = None, key: str | None = None, transport: httpx.BaseTransport | None = None):
        self.base = (base_url or os.environ.get("HERMES_API_URL") or DEFAULT_URL).rstrip("/")
        key = key if key is not None else os.environ.get("HERMES_API_KEY", "")
        self.http = httpx.Client(
            base_url=self.base,
            headers={"Authorization": f"Bearer {key}"},
            timeout=httpx.Timeout(30.0),
            transport=transport,
        )

    def _call(self, method: str, path: str, **kw) -> httpx.Response:
        try:
            res = self.http.request(method, path, **kw)
        except httpx.HTTPError as e:
            # Transport failure is uncertain, never a rejection: the run may have started.
            raise HermesError("uncertain", 0, "unreachable", f"Hermes unreachable: {e}") from e
        if res.is_success:
            return res
        code = str(res.status_code)
        try:
            code = (res.json().get("error") or {}).get("code") or code
        except (ValueError, AttributeError):
            pass
        raise HermesError(classify(res.status_code), res.status_code, code, f"Hermes {res.status_code} ({code}) on {path}", _retry_after(res))

    def health(self) -> dict:
        return self._call("GET", "/health/detailed").json()

    def capabilities(self) -> dict:
        return self._call("GET", "/v1/capabilities").json()

    def create_run(self, key: str, payload: dict) -> dict:
        """POST /v1/runs. An identical retry under the same key replays the original admission."""
        res = self._call("POST", "/v1/runs", headers={"Idempotency-Key": key}, json=payload)
        body = res.json()
        return {"run_id": str(body["run_id"]), "replayed": res.headers.get("Idempotency-Replayed") == "true", "body": body}

    def status(self, run_id: str) -> dict:
        return self._call("GET", f"/v1/runs/{run_id}").json()

    def stop(self, run_id: str) -> None:
        self._call("POST", f"/v1/runs/{run_id}/stop")

    def events(self, run_id: str, until: float | None = None, clock=time.time) -> Iterator[dict]:
        """Every retained event from the start (no cursor: a replay rebuilds the whole answer).

        Ends at EOF, or at `until` (checked on every line, keepalive comments included, so a quiet
        stream cannot hold the caller past its deadline). EOF is not completion; the caller
        reconciles by status."""
        read = 300.0 if until is None else max(1.0, min(300.0, until - clock() + 5))
        try:
            with self.http.stream(
                "GET", f"/v1/runs/{run_id}/events",
                headers={"Accept": "text/event-stream"},
                timeout=httpx.Timeout(30.0, read=read),
            ) as res:
                if not res.is_success:
                    raise HermesError("observation", res.status_code, "events", f"Hermes events {res.status_code}")

                def lines():
                    for line in res.iter_lines():
                        if until is not None and clock() >= until:
                            return
                        yield line

                for frame in parse_sse(lines()):
                    ev = frame_event(frame)
                    if ev is not None:
                        yield ev
        except httpx.HTTPError as e:
            raise HermesError("observation", 0, "stream", f"event stream failed: {e}") from e
