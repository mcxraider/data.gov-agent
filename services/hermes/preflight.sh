#!/bin/sh
# Readiness for the Hermes API gateway. An open port and an HTTP 200 from /health prove only
# that aiohttp is listening: /health runs no readiness checks at all, and /health/detailed
# returns 200 even when it says "degraded". So this inspects the JSON.
#
#   preflight.sh --quick   liveness + the capabilities this app's recovery guarantees need.
#                          Cheap enough for a 15s healthcheck: no model call, no MCP round trip.
#   preflight.sh           the above plus both MCP servers and a real retrieval query. Run once
#                          at startup; it costs an agent turn.
#
# Exits non-zero with a reason on stderr, so `docker compose up --wait` fails loudly rather
# than handing the user a browser that cannot answer anything.
set -eu

BASE="http://127.0.0.1:${API_SERVER_PORT:-8642}"
READY="${PREFLIGHT_READY_FILE:-/tmp/hermes-preflight-ready}"
: "${API_SERVER_KEY:?API_SERVER_KEY is required}"
WORK="${TMPDIR:-/tmp}/preflight.$$"
mkdir -p "$WORK"
trap 'rm -rf "$WORK"' EXIT

fail() {
    echo "preflight: $1" >&2
    exit 1
}

get() {
    curl -fsS --max-time "${2:-8}" -H "Authorization: Bearer $API_SERVER_KEY" "$BASE$1" \
        || fail "$1 did not answer"
}

# jq is not in this image, and the payloads are small and machine-generated. python3 comes with
# the Hermes install, so the parsing is done there rather than with fragile grep.
py() {
    WORK="$WORK" python3 -c "$1" || exit 1
}

curl -fsS --max-time 5 "$BASE/health" >/dev/null || fail "/health did not answer"

get /health/detailed | py '
import json, sys
d = json.load(sys.stdin)
checks = (d.get("readiness") or {}).get("checks") or {}
# `status` is "ok" only when every check is; anything else names the checks that are not, so a
# degraded state is reported rather than rounded up to healthy.
bad = {k: v for k, v in checks.items() if v.get("status") != "ok"}
if d.get("status") != "ok" or bad:
    print("readiness %s: %s" % (d.get("status"), json.dumps(bad)), file=sys.stderr)
    sys.exit(1)
'

get /v1/capabilities | py '
import json, sys
f = (json.load(sys.stdin).get("features") or {})
missing = [k for k in ("run_submission", "run_status", "run_events_sse", "run_stop") if not f.get(k)]
idem = f.get("runs_idempotency") or {}
if not idem.get("supported"):
    missing.append("runs_idempotency")
# Durability is load-bearing, not cosmetic: a memory-only ledger forgets an admission across a
# gateway restart, and the app would then have no safe way to recover a lost acceptance — the
# exact retry could run the question a second time. Fail rather than ship that quietly.
elif not idem.get("durable"):
    missing.append("runs_idempotency.durable (memory-only ledger: lost-response recovery is unsafe)")
# Not required: without it an unknown outcome needs the manual runbook procedure instead of the
# in-app acknowledgement, which is a documented degradation, not a broken app.
if not f.get("run_unknown_resolution"):
    print("preflight: note: run_unknown_resolution unavailable; unknown turns need operator "
          "reconciliation (see the runbook)", file=sys.stderr)
if missing:
    print("missing Runs capabilities: %s" % ", ".join(missing), file=sys.stderr)
    sys.exit(1)
'

if [ "${1:-}" = "--quick" ]; then
    [ -f "$READY" ] || fail "full startup preflight has not succeeded"
    exit 0
fi
rm -f "$READY"

# Check real tool results, independently of what the model claims in its answer.
python3 "$(dirname "$0")/preflight_mcp.py" || fail "MCP tool checks failed"

# The expensive half. One real run, which exercises both MCP servers and the model gateway: if
# retrieval has no vectors or datagov is unreachable, this is where it shows.
echo "preflight: checking MCP connectivity and retrieval with one live query…" >&2
curl -fsS --max-time 180 -X POST "$BASE/v1/runs" \
    -H "Authorization: Bearer $API_SERVER_KEY" -H "Content-Type: application/json" \
    -H "Idempotency-Key: preflight-$(date +%s)" \
    -d '{"input":"Name one dataset about HDB resale prices. Search, then answer in one line."}' \
    >$WORK/run.json || fail "POST /v1/runs was refused"

RUN_ID=$(py 'import json, os;print(json.load(open(os.environ["WORK"] + "/run.json"))["run_id"])') \
    || fail "no run_id in the admission response"

# Poll rather than hold an SSE stream open: one fewer thing to go wrong in a startup script.
i=0
while [ "$i" -lt 60 ]; do
    get "/v1/runs/$RUN_ID" 30 >$WORK/status.json
    STATUS=$(py 'import json, os;print(json.load(open(os.environ["WORK"] + "/status.json"))["status"])')
    case "$STATUS" in
        completed) break ;;
        failed|cancelled|interrupted|unknown)
            py 'import json, os, sys;d=json.load(open(os.environ["WORK"] + "/status.json"));print(d.get("error") or d.get("output") or "", file=sys.stderr)'
            fail "the preflight run ended $STATUS" ;;
    esac
    i=$((i + 1))
    sleep 3
done
[ "$STATUS" = "completed" ] || fail "the preflight run did not finish within 180s"

# A completed run proves the model answered. It does not prove retrieval found anything, which
# is the failure this is really looking for: qmd serving with no vectors answers, just badly.
py '
import json, os, sys
out = (json.load(open(os.environ["WORK"] + "/status.json")).get("output") or "")
if "d_" not in out:
    print("preflight: the agent answered without citing a dataset ID — retrieval is probably "
          "not ready. Output: %r" % out[:400], file=sys.stderr)
    sys.exit(1)
'
echo "preflight: ok" >&2
touch "$READY"
