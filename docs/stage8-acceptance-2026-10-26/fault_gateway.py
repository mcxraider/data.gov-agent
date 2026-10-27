"""Synthetic Runs service for browser-only failure controls; no model/data credentials."""
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

RUNS, KEYS = {}, {}
LOCK = threading.Lock()


def state(run):
    if run.get("forced"):
        return run["forced"]
    if run["mode"] == "approval":
        return "waiting_for_approval"
    if run["mode"] == "clarification":
        return "running"
    if run["mode"] == "unknown":
        return "unknown"
    if run["mode"] == "stop":
        return "running"
    if time.time() - run["created"] < 5:
        return "running"
    return "failed" if run["mode"] == "partial" else "completed"


def view(run):
    status = state(run)
    out = {"run_id": run["id"], "status": status}
    if status in ("completed", "failed", "cancelled", "interrupted"):
        out["output"] = "PREFIX preserved — complete fixture answer."
        if run["mode"] == "chart":
            out["output"] += "\n\n![Missing fixture chart](/api/charts/000000000000.png)"
    if status == "failed":
        out.update(error="iteration_budget_exhausted", partial=True)
    if status == "unknown":
        out.update(admission_id="fixture-admission", execution_generation=4)
    if run["mode"] == "approval" and status == "waiting_for_approval":
        out["pending_controls"] = [{"kind": "approval", "request_id": "fixture-prompt"}]
    if run["mode"] == "clarification" and status == "running":
        out["pending_controls"] = [{"kind": "clarify", "request_id": "fixture-prompt"}]
    return out


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def respond(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or "{}")
        if self.path == "/v1/runs":
            key = self.headers.get("Idempotency-Key")
            with LOCK:
                if key in KEYS:
                    run = RUNS[KEYS[key]]
                    if body != run["payload"]:
                        return self.respond(409, {"error": {"code": "idempotency_conflict"}})
                else:
                    rid = "fixture_" + str(len(RUNS) + 1)
                    mode = body["input"].split(":", 1)[-1].strip()
                    run = {"id": rid, "mode": mode, "created": time.time(), "payload": body,
                           "posts": 0, "stops": 0}
                    RUNS[rid] = run
                    KEYS[key] = rid
                run["posts"] += 1
            if run["mode"] == "lost" and run["posts"] == 1:
                self.close_connection = True
                return
            return self.respond(202, {"run_id": run["id"], "status": state(run)})
        run = RUNS.get(self.path.split("/")[3])
        if not run:
            return self.respond(404, {})
        if self.path.endswith("/stop"):
            run["stops"] += 1
            run["forced"] = "cancelled"
        elif self.path.endswith("/resolve-unknown"):
            if body != {"admission_id": "fixture-admission", "execution_generation": 4}:
                return self.respond(409, {})
            run["forced"] = "interrupted"
        self.respond(200, view(run))

    def do_GET(self):
        if self.path == "/fixture/stats":
            return self.respond(200, [{"id": r["id"], "mode": r["mode"], "posts": r["posts"],
                                       "stops": r["stops"], "status": state(r)} for r in RUNS.values()])
        run = RUNS.get(self.path.split("/")[3])
        if not run:
            return self.respond(404, {})
        if not self.path.endswith("/events"):
            return self.respond(200, view(run))
        if run["mode"] in ("expiry", "approval", "clarification", "unknown"):
            return self.respond(404, {})
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()

        def event(name, seq, **fields):
            data = dict(event=name, seq=seq, **fields)
            self.wfile.write(("data: " + json.dumps(data) + "\n\n").encode())
            self.wfile.flush()

        try:
            if run["mode"] == "gap":
                event("replay.truncated", 1)
                event("message.delta", 2, delta="MUST NOT APPEND")
            else:
                event("message.delta", 1, delta="PREFIX preserved")
                event("message.delta", 1, delta="DUPLICATE MUST NOT APPEND")
            while state(run) in ("running", "waiting_for_approval"):
                time.sleep(0.1)
            final = view(run)
            event("run." + final.pop("status"), 3, **final)
        except (BrokenPipeError, ConnectionResetError):
            pass


ThreadingHTTPServer(("0.0.0.0", 8642), Handler).serve_forever()
