#!/bin/sh
# Drive preflight.sh through a curl shim, one scenario per case. No socket, so it runs anywhere:
#
#   sh services/hermes/test/test_preflight.sh
#
# bin/curl serves canned payloads chosen by $SCEN. It mirrors the real curl only as far as
# preflight.sh uses it — that is the point: these cases pin the script's JSON handling, not the
# gateway's. A live gateway is Stage 8's job.
cd "$(dirname "$0")" || exit 1
pass=0; fail=0
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
cp "${1:-../preflight.sh}" "$WORK/preflight.sh"
# MCP protocol/result validation has its own tests; this suite isolates readiness publication.
echo 'pass' > "$WORK/preflight_mcp.py"
PF="$WORK/preflight.sh"
check() { # label scenario mode expected_exit [expected_stderr_regex]
  rm -f "$WORK/ready"
  [ "$2" = no_ready ] || touch "$WORK/ready"
  SCEN="$2" PREFLIGHT_READY_FILE="$WORK/ready" PATH="$(pwd)/bin:$PATH" API_SERVER_KEY=0123456789abcdef0123 \
    sh "$PF" $3 >/dev/null 2>"$WORK/out.txt"
  got=$?
  ok=1
  [ "$got" = "$4" ] || ok=0
  if [ -z "$3" ]; then
    if [ "$got" = 0 ]; then [ -f "$WORK/ready" ] || ok=0
    else [ ! -f "$WORK/ready" ] || ok=0; fi
  fi
  if [ -n "$5" ] && ! grep -qE "$5" "$WORK/out.txt"; then ok=0; fi
  if [ "$ok" = 1 ]; then pass=$((pass+1)); echo "ok   $1"
  else fail=$((fail+1)); echo "FAIL $1: expected exit $4${5:+ matching /$5/}, got $got"; sed 's/^/       /' "$WORK/out.txt"; fi
}
check "healthy --quick"                         ok            --quick 0
check "quick waits for full startup success"    no_ready      --quick 1 'has not succeeded'
check "healthy, full startup check"             ok            ""      0
check "a dead gateway is caught"                dead          --quick 1 'health did not answer'
check "degraded disk is named, not rounded up"  degraded      --quick 1 'disk'
check "session_store retrying is caught"        session_retrying --quick 1 'session_store'
check "a memory-only ledger is refused"         memory_ledger --quick 1 'durable'
check "a missing Runs capability is refused"    no_stop       --quick 1 'run_stop'
check "unauthenticated capabilities fails"      caps_unauthorized --quick 1 'capabilities did not answer'
check "no unknown-resolution warns but passes"  no_unknown    --quick 0 'operator reconciliation'
check "a failed preflight run is caught"        run_fails     ""      1 'ended failed'
check "an unknown preflight run is caught"      run_unknown   ""      1 'ended unknown'
check "an answer citing no dataset is caught"   no_dataset    ""      1 'retrieval is probably'
check "a 429 on admission is caught"            busy          ""      1 'refused'
echo "--- $pass passed, $fail failed"
[ "$fail" = 0 ]
