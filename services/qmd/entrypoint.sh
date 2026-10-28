#!/bin/sh
set -e

: "${TYPESAFE_API_KEY:?TYPESAFE_API_KEY is required for the Jev reranker}"

: "${QMD_API_KEY:?QMD_API_KEY is required for remote query expansion}"

: "${QMD_BASE_URL:?QMD_BASE_URL is required (compose maps it from CUSTOM_URL)}"

mkdir -p "$XDG_CONFIG_HOME/qmd" "$XDG_CACHE_HOME/qmd"
cp /app/index.yml "$XDG_CONFIG_HOME/qmd/index.yml"

# index.yml carries a ${QMD_BASE_URL} placeholder, not a hardcoded host — qmd does no env
# expansion of its own, so substitute here. A missed substitution leaves the literal token and
# qmd fails on the first remote call, which is the failure mode we want over a wrong host.
sed -i "s|\${QMD_BASE_URL}|$QMD_BASE_URL|" "$XDG_CONFIG_HOME/qmd/index.yml"
if grep -q '${QMD_BASE_URL}' "$XDG_CONFIG_HOME/qmd/index.yml"; then
    echo "qmd: base_url placeholder not substituted" >&2
    exit 1
fi

# index.yml already declares the collection; this is for a hand-wiped config.
qmd collection list 2>/dev/null | grep -q datagov \
  || qmd collection add /data/corpus --name datagov --mask "**/*.md"

# Ingest metadata into SQLite/FTS. This populates BM25 only — it creates no vectors, and never
# touches the embedding model.
qmd update

# Then the vectors. This replaces the old manual `qmd embed` step: SOUL.md sends `vec` and
# `hyde` slots on every query, and with no vectors qmd DROPS those two slots silently — no
# warning, no flag in the response, just a different (two-slot) ranking that reads like a
# normal result. Serving before this finishes produces quietly worse answers, which is worse
# than failing.
#
# Incremental: the unit is the content hash, so unchanged documents are skipped and only new or
# edited ones cost anything. A rebuilt corpus re-embeds just what changed. First boot is the
# expensive one (~10-15 min for ~4,660 docs, including the ~300 MB tokenizer GGUF that gets
# downloaded lazily here even though embedding itself is remote).
#
# --timeout 0 removes the 30-minute session cap, which matters because hitting it is NOT an
# error: the remaining batches are skipped with a warning and the command still exits 0.
qmd embed --timeout 0

# `qmd embed` exits 0 in several ways that leave the index incomplete: the session cap expiring,
# a remote embedding API failing every chunk (each failure is counted, not raised), and a
# concurrent embed holding the lockfile ("Skipping."). So the exit code is not the check — the
# pending count is. `qmd status` prints a `Pending:` line only when work remains.
if qmd status | grep -q 'Pending:'; then
    echo "qmd: embedding did not complete — these documents would answer lexical-only:" >&2
    qmd status | grep -A1 'Pending:' >&2
    echo "qmd: re-run the container to continue (embedding resumes where it stopped)." >&2
    exit 1
fi

echo "qmd: index ready (BM25 + vectors); starting MCP on :8181" >&2
exec qmd mcp --http --host 0.0.0.0 --port 8181
