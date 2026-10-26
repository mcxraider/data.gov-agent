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
if [ -d /data/runs/cli ]; then
    trap export_cli_sessions EXIT INT TERM
fi

"$@"
