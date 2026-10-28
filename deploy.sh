#!/usr/bin/env bash
# Pull main, rebuild, recreate changed services, wait for healthchecks. See docs/runbook.md.
set -euo pipefail
cd "$(dirname "$0")"

git pull --ff-only origin main
docker compose config --quiet
docker compose build
# 1800s: qmd's first boot embeds the corpus before it reports healthy (runbook "Start the stack").
docker compose up -d --remove-orphans --wait --wait-timeout 1800
docker compose ps
docker image prune -f   # dangling only; -a would drop the cli/eval profile images
