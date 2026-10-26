# CLAUDE.md

Agent over every dataset on data.gov.sg. Read `README.md` first — it has the architecture,
setup, and the API quirks. This file is only the things that bite while editing.

> `AGENTS.md` is a symlink to this file. Edit one, both change.

## Documentation

- data.gov.sg API: https://guide.data.gov.sg/developer-guide/api-overview
- TypeSafe (Jev reranker): https://docs.typesafe.ai/introduction

## Layout

| Path | Notes |
|---|---|
| `services/indexer/build_corpus.py` | One-shot. Writes `data/corpus/<agency>/<d_id>.md`, one per dataset. |
| `services/datagov-mcp/datagov.py` | The only place that talks HTTP to data.gov.sg. |
| `services/datagov-mcp/dataset_errors.py` | `DatasetError(code, message)` — shared by every converter. Import it from here. |
| `services/datagov-mcp/geojson_data.py` | GeoJSON → Parquet conversion. |
| `services/datagov-mcp/xlsx_data.py` | Single-sheet XLSX → Parquet. Sheet name rides in the Arrow schema metadata. |
| `services/datagov-mcp/server.py` | FastMCP tools: schema, load, `run_pandas`, `make_chart`. Handles CSV, GeoJSON, XLSX. |
| `services/qmd/index.yml` | qmd collection config. Retrieval behaviour lives here, not in code. |
| `services/hermes/SOUL.md` | Agent behaviour. Prompt changes go here, never into Python. |
| `services/hermes/config.yaml` | Provider, tool surface, MCP wiring. Not `hermes tools`. |
| `services/hermes/entrypoint.sh` | Copies config/SOUL in, writes `.env`, exports session transcripts on exit. |
| `web/app` | Next.js browser + `/chat`. Dataset pages hit data.gov.sg directly. |
| `web/app/api/chat/route.ts` | **Mock** agent stream. Its header is the event contract; Hermes goes here. |
| `docs/hermes-live-evaluation.md` | Live audit of 3 runs + the two P1 cache bugs. Evidence in `docs/live-tests-2026-10-26/`. |
| `docs/frontend-hermes-deployment-plan.md` | Plan for replacing the mock route with a live Hermes `api_server`. Not wired yet. |

`data/` is generated and gitignored: `corpus/`, `cache/` (parquet + qmd sqlite + models),
`charts/`.

## Rules that matter here

- **No retrieval code.** Hybrid search and reranking are qmd + Jev. If retrieval is wrong, fix
  `index.yml`, the corpus shape, or `SOUL.md` — do not write a reranker.
- **Behaviour is prose.** Model instructions belong in `SOUL.md`. Resist moving them into tools.
- **The agent expands its own queries.** `SOUL.md` sends one `mcp__qmd__query` per turn with four
  typed `searches`; that bypasses qmd's remote expansion deliberately. Slot 1 gets double weight in
  the fusion — keep it short. Never send `query` and `searches` together.
- **Tool surface is declared, not picked.** `hermes tools` writes `platform_toolsets.<platform>`,
  which is per-surface, and the entrypoint overwrites `$HERMES_HOME/config.yaml` on every start.
  Edit `services/hermes/config.yaml`. `HERMES_KEEP_LOCAL_CONFIG=1` opts out for one session, and
  then the repo copy stops applying — copy anything worth keeping back.
- **`disabled_toolsets` does not close `execute_code`.** Its RPC bridge falls back to all of
  `SANDBOX_ALLOWED_TOOLS` (terminal, read/write file, patch, search). `code_execution.sandbox_tools`
  is the real ceiling; keep the two in step.
- **One dataset = one markdown file.** Body is name + description only, so Jev reranks whole
  datasets rather than fragments. Frontmatter is `agency` and `format` and nothing else — qmd
  embeds frontmatter verbatim, so `datasetId` (it's the filename), `name` (it's the heading) and
  `lastUpdated` were noise in the vector. Don't add a key the search can't use.
- **A new format touches three places in `server.py`.** The version tuple `_cached` scans, the
  `fmt`→cache-dir map, and `_schema`'s per-format branch. Cache dirs are `v2` (CSV),
  `geojson-v1`, `xlsx-v1` — never reuse a dir for a changed representation.
- **All HTTP through `datagov.py`.** It owns the `User-Agent`, the offset paging, and the 10,000
  limit cap — all three are load-bearing (see README's quirks section).
- `CUSTOM_URL` is already `/v1`-equivalent. Appending `/v1` breaks the gateway.
- `run_pandas` execs model-written code in-process; the container is the sandbox. Don't widen its
  egress or hand it credentials.

## Tests

```bash
docker compose run --rm datagov-mcp python -m pytest test_server.py -v   # ~67, live API
docker compose run --rm indexer python test_corpus.py                    # 4
cd web && node --test app/chat/toolLabel.test.ts                         # no runner, Node strips types
```

They hit production on purpose — the broken `links.next` cursor is the kind of bug a fixture
hides. `-m "not live"` skips the network. Keep new API-shape assertions live.

## Gotchas

- First `qmd` boot is 10–15 min (model download + embedding ~4,660 docs). Not a hang.
- `qmd update` then `qmd embed`, in that order; declaring the collection indexes nothing.
- Rebuilding the corpus means re-running both. Deleting `data/cache/` costs you the 15 minutes.
- `_frame` trusts any parquet on disk: a truncated load reads back as complete, and nothing checks
  freshness. Known P1s — don't write docs or prompts that assume a cache hit is complete and current.
- Session transcripts land in `data/runs/cli/`, exported per session id. Bulk export filters on
  `ended_at IS NOT NULL`, so it would always miss the run that just ended.
- `data/` also has `runs/` and `app/` (per-user JSON: profile + chat history), all gitignored.
