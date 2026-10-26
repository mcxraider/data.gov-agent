#!/bin/sh
set -e

: "${CUSTOM_URL:?CUSTOM_URL is required}"
: "${CUSTOM_KEY:?CUSTOM_KEY is required}"
: "${CUSTOM_MODEL:?CUSTOM_MODEL is required}"

mkdir -p "$HERMES_HOME"

# The checked-in config is the source of truth, so it is copied on every start — otherwise a
# stale copy on the hermes-state volume silently outlives an edit to the repo. The cost is that
# `hermes tools` / `hermes config set`, which write $HERMES_HOME/config.yaml, do not survive a
# restart: configure the tool surface in services/hermes/config.yaml instead (agent.disabled_toolsets
# and mcp_servers.*.tools.include are both declared there, and apply to every surface, not just the CLI).
#
# HERMES_KEEP_LOCAL_CONFIG=1 opts out for a session of interactive experimentation. Edits then
# persist on the volume and the repo copy no longer applies — so anything worth keeping must be
# copied back into services/hermes/config.yaml, or the next operator will not have it.
if [ "${HERMES_KEEP_LOCAL_CONFIG:-0}" = "1" ] && [ -f "$HERMES_HOME/config.yaml" ]; then
    echo "HERMES_KEEP_LOCAL_CONFIG=1: keeping $HERMES_HOME/config.yaml; services/hermes/config.yaml is NOT applied." >&2
else
    cp /app/config.yaml "$HERMES_HOME/config.yaml"
fi
cp /app/SOUL.md "$HERMES_HOME/SOUL.md"

# Secrets live in .env, not config.yaml (config.yaml only names the key_env).
umask 077
cat >"$HERMES_HOME/.env" <<EOF
CUSTOM_KEY=$CUSTOM_KEY
EOF
chmod 600 "$HERMES_HOME/.env"

# Fail loudly here rather than at the first LLM call.
if ! hermes config check >/tmp/hermes-config-check.log 2>&1; then
    cat /tmp/hermes-config-check.log >&2
    exit 1
fi

# Which Hermes this actually is. The image installs from a branch unless HERMES_REPO_REF pins a
# SHA, so without this line a bug report cannot say what code was running.
[ -f /opt/hermes-revision ] && echo "hermes: /opt/hermes at $(cat /opt/hermes-revision)" >&2

# Session transcripts. state.db lives on the hermes-state volume, so history survives a run;
# this dumps it to the bind mount so it lands on the host too. Exporting *every* cli session with
# --force on each exit is cheaper than tracking which id this run was, and the md writer is
# one-file-per-session, so re-exports just overwrite in place.
#
# Per-id, not one bulk `--source` export: bulk export selects through list_prune_candidates, whose
# WHERE is hard-guarded on `ended_at IS NOT NULL`, and a CLI row is still open when this trap fires
# — so the run that just finished would be the one session always missing, and `export` has no
# --include-open.
#
# No --source either. The label depends on how the agent was invoked: a TUI run lands as `local`
# (which only `--source cli` matches, via the listing reader's alias) while `hermes -z` lands as
# `oneshot`, so any single value silently drops the other half. This container only ever makes CLI
# sessions, so an unfiltered listing is both correct and shorter.
export_cli_sessions() {
    hermes sessions list --limit 500 2>/dev/null \
        | awk '{print $NF}' | grep '^local-' \
        | while read -r id; do
            hermes sessions export --format md --session-id "$id" --yes --force \
                /data/runs/cli >/dev/null 2>&1 || true
        done
    rename_by_sgt
}

# The md writer names files by session id, which sorts by nothing useful. Prefix each with its
# SG-local creation time (read back out of the frontmatter) so a plain file listing is chronological.
# The glob only matches unprefixed names, and created_at never changes, so a re-export's prefix is
# the same string and `mv -f` overwrites in place instead of accumulating copies.
rename_by_sgt() {
    for f in /data/runs/cli/local-*.md; do
        [ -e "$f" ] || continue
        created=$(sed -n 's/^created_at: "\(.*\)"$/\1/p' "$f" | head -1)
        ts=$(TZ=Asia/Singapore date -d "$created" +%Y%m%d-%H%M%S 2>/dev/null) || continue
        [ -n "$ts" ] && mv -f "$f" "/data/runs/cli/$ts-$(basename "$f")"
    done
}
# The gateway path must get SIGTERM itself: `exec` replaces this shell, so docker's stop signal
# reaches Hermes rather than a shell that ignores it while its child runs. `init: true` reaps
# zombies and forwards to its direct child, not through a waiting shell.
#
# This is also why the two paths are split: `exec` cannot coexist with an EXIT trap, and the
# gateway has no per-session transcript to export (it is long-lived, and bulk export filters on
# `ended_at IS NOT NULL`, so an open session would be missed anyway).
# Compose passes the whole command ("hermes gateway run"), so $1 is `hermes` and the subcommand
# is $2. Matching $1 against "gateway" silently never fired — and the failure was invisible,
# because the CLI fallthrough still starts a working gateway, just without exec or preflight.
case "${1:-} ${2:-}" in
    "hermes gateway" | "gateway "*)
        rm -f "${PREFLIGHT_READY_FILE:-/tmp/hermes-preflight-ready}"
        # One full readiness check, in the background, against the gateway this exec is about to
        # become. It needs a listening server, so it cannot run first; and the healthcheck only
        # runs --quick, because the full check costs a model turn and would otherwise fire every
        # 15 seconds. Only a successful full check publishes the marker required by --quick.
        (
            i=0
            while [ "$i" -lt 60 ]; do
                curl -fsS --max-time 3 "http://127.0.0.1:${API_SERVER_PORT:-8642}/health" >/dev/null 2>&1 && break
                i=$((i + 1))
                sleep 2
            done
            /app/preflight.sh || echo "entrypoint: startup preflight FAILED (above). The gateway is up but the stack is not ready." >&2
        ) &
        exec "$@"
        ;;
esac

if [ -d /data/runs/cli ]; then
    trap export_cli_sessions EXIT INT TERM
fi

# CLI, unchanged: a foreground child, so the TUI keeps the terminal. (Backgrounding it to
# forward signals by hand would hand stdin to a background job, and the TUI would take SIGTTIN
# on its first read.) `docker compose run` delivers Ctrl-C to the whole foreground group, which
# is how the trap above fires for an interactive session.
"$@"
