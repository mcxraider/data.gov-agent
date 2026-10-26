"""Local Stage 8 evidence helpers. Uses only dedicated stage8 users."""
import json
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent
TERMINAL = {"completed", "failed", "cancelled", "interrupted"}


def save(name, value):
    (OUT / name).write_text(value if isinstance(value, str) else json.dumps(value, indent=2))


def app(user, path, body=None, method=None):
    headers = {"Cookie": "user=" + user, "Content-Type": "application/json"}
    req = urllib.request.Request("http://localhost:3000" + path,
                                 None if body is None else json.dumps(body).encode(), headers,
                                 method=method)
    try:
        response = urllib.request.urlopen(req, timeout=40)
    except urllib.error.HTTPError as e:
        response = e
    with response:
        text = response.read().decode()
        try:
            value = json.loads(text)
        except ValueError:
            value = text
        return response.status, value


def stored(user="stage8-a"):
    assert user.startswith("stage8-")
    return json.loads((ROOT / "data/app/users" / (user + ".json")).read_text())


def gateway(path, body=None, method=None):
    # The credential stays inside the container environment; never in command arguments/output.
    code = '''import json,os,urllib.request,urllib.error
args = json.loads(%r)
request = urllib.request.Request("http://localhost:8642" + args[0],
    None if args[1] is None else json.dumps(args[1]).encode(),
    {"Authorization":"Bearer " + os.environ["API_SERVER_KEY"],"Content-Type":"application/json"},
    method=args[2])
try: response = urllib.request.urlopen(request, timeout=40)
except urllib.error.HTTPError as e: response=e
print(json.dumps({"status":response.status,"body":json.loads(response.read())}))
''' % json.dumps([path, body, method])
    result = subprocess.run(["docker", "compose", "exec", "-T", "hermes-api", "python3", "-"],
                            input=code, text=True, capture_output=True, check=True, cwd=ROOT)
    return json.loads(result.stdout)


def observe_native(run_id, name):
    code = '''import json,os,urllib.request
req=urllib.request.Request("http://localhost:8642/v1/runs/" + %r + "/events",
    headers={"Authorization":"Bearer " + os.environ["API_SERVER_KEY"], "Accept":"text/event-stream"})
with urllib.request.urlopen(req,timeout=180) as response:
    for raw in response:
        line=raw.decode().strip()
        if not line.startswith("data:"): continue
        event=json.loads(line[5:])
        print(json.dumps(event),flush=True)
        if event.get("event") in ("run.completed","run.failed","run.cancelled","run.interrupted"): break
''' % run_id
    with (OUT / name).open("w") as log:
        return subprocess.Popen(["docker", "compose", "exec", "-T", "hermes-api", "python3", "-"],
                                stdin=subprocess.PIPE, stdout=log, stderr=log, text=True, cwd=ROOT), code


def wait(user, chat_id, name, timeout=300):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        status, body = app(user, "/api/chats/" + chat_id + "/run")
        save(name + "-status.json", {"http": status, "body": body})
        turn = body.get("turn") or {}
        if turn.get("status") in TERMINAL:
            chat = next(c for c in stored(user)["chats"] if c["id"] == chat_id)
            save(name + "-answer.md", body.get("content", ""))
            save(name + "-correlation.json", {"chat": chat["id"], "session": chat["session"],
                 "turns": [{k:v for k,v in t.items() if k not in ("key", "payload")} for t in chat["turns"]]})
            return body
        time.sleep(3)
    raise TimeoutError(name)
