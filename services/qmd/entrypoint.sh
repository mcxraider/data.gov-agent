#!/bin/sh
set -e

: "${TYPESAFE_API_KEY:?TYPESAFE_API_KEY is required for the Jev reranker}"

: "${QMD_API_KEY:?QMD_API_KEY is required for remote query expansion}"

mkdir -p "$XDG_CONFIG_HOME/qmd" "$XDG_CACHE_HOME/qmd"
cp /app/index.yml "$XDG_CONFIG_HOME/qmd/index.yml"

# index.yml already declares the collection; this is for a hand-wiped config.
qmd collection list 2>/dev/null | grep -q datagov \
  || qmd collection add /data/corpus --name datagov --mask "**/*.md"

# Ingest metadata into SQLite/FTS. Embeddings remain disabled for this deployment.
qmd update

exec qmd mcp --http --host 0.0.0.0 --port 8181
