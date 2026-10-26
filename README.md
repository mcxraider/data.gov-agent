# WOG data.gov.sg Agent

An agent over every dataset on data.gov.sg, for Whole-of-Government officers. It does two things:

1. **Finds** the right datasets for a natural-language question — hybrid BM25 and vector search with remote query expansion
   over all ~4,660 dataset names and descriptions, reranked by TypeSafe Jev for precision.
2. **Answers** the question — downloads the chosen datasets, runs disk-backed SQL, optionally transforms or charts small results with pandas,
   and hands back the number *together with the code that produced it*.

Hermes drives it from the CLI. The frontend is a data.gov.sg-lookalike dataset browser with a
login and a chat page; the chat page streams from a **mock** agent route, not from Hermes yet.

A live audit of three end-to-end runs, with independent recomputation and two P1 cache bugs, is in
[`docs/hermes-live-evaluation.md`](docs/hermes-live-evaluation.md).

## Architecture

```
indexer ──writes──> data/corpus/*.md ──indexed by──> qmd (MCP :8181)
   (data.gov.sg list API)                            BM25 + vectors + RRF + Jev rerank
                                                           │  4 typed searches per turn
                                                      hermes CLI ── gpt-6.1-sol
                                                       │           └─> data/runs/cli/*.md
                                               datagov-mcp (MCP :8000)
                                               bulk download · DuckDB · pandas · matplotlib

web (:3000) ── dataset browser (direct to data.gov.sg) + /chat ──> mock route, not Hermes yet
```

| Service | What it is |
|---|---|
| `indexer` | One-shot job. Pages the dataset list API and writes one markdown file per dataset. ~12s for ~4,660 datasets. |
| `qmd` | [qmd](https://github.com/mcxraider/qmd-TAP) over that corpus, served as an MCP server. Jev does the reranking — we write no reranking code. |
| `datagov-mcp` | Python MCP server: `get_dataset_schema`, `load_dataset`, `run_sql`, `run_pandas`, `make_chart`. |
| `hermes` | [hermes-agent](https://github.com/mcxraider/hermes-agent-TAP) CLI, pointed at both MCP servers. Behaviour lives in `services/hermes/SOUL.md`; tool surface in `config.yaml`. Transcripts export to `data/runs/cli/` on exit. |
| `web` | Next.js browser + chat UI. Dataset pages call data.gov.sg directly; the chat page talks to a mock route. |

**Why markdown?** qmd indexes markdown files, so "RAG over dataset metadata" is just one `.md`
per dataset in a directory. No vector DB, no embedding pipeline, no retrieval code.

**One dataset = one chunk.** Each file is only the dataset's name and description, so a document
*is* a dataset. Jev then reranks whole datasets rather than fragments of them. Frontmatter carries
`agency` and `format` only, as filterable keys instead of embedding dilution — qmd embeds
frontmatter verbatim, so the dataset ID (already the filename), the name (already the heading) and
the last-updated timestamp were noise in the vector and have been dropped.

## Setup

```bash
cp .env.example .env     # then fill it in
```

| Variable | Notes |
|---|---|
| `TYPESAFE_API_KEY` | For qmd's Jev reranker. Required. |
| `CUSTOM_URL` | OpenAI-compatible gateway base, e.g. `https://api.ai.tech.gov.sg/platform/models`. Already `/v1`-equivalent — **do not** append `/v1`. |
| `CUSTOM_KEY` | Gateway key. |
| `CUSTOM_MODEL` | e.g. `gpt-6.1-sol`. |
| `DATAGOV_API_KEY` | Optional. Higher rate limits. |

## Run

```bash
docker compose up --build indexer      # refresh the corpus (~12s)
docker compose up -d qmd datagov-mcp   # wait for both healthchecks
docker compose run --rm hermes         # interactive agent
```

The qmd image builds the sibling `../qmd-TAP` checkout, including its remote-provider and
TypeSafe support. Keep that checkout beside this repository. `models.provider` in
`services/qmd/index.yml` selects `gpt-6-luna` for query expansion. Compose maps
`CUSTOM_KEY` to `QMD_API_KEY`; Hermes keeps using `CUSTOM_MODEL` for answers.
The qmd build uses that checkout’s frozen `bun.lock`. Hermes installs from
`https://github.com/mcxraider/hermes-agent-TAP.git`, explicitly selected by the
Compose build argument; it does not copy the local Hermes checkout.

The entrypoint runs `qmd update` to ingest metadata into SQLite/FTS, then serves MCP.
Embedding runs explicitly rather than on every container startup:

```bash
docker compose exec -T qmd qmd embed --timeout 0
```

The corpus is embedded with `text-embedding-3-small` at 1,536 dimensions. On
26 October 2026, all 4,664 documents produced 4,633 chunks in 4m 22s, with none
pending. 84 datasets share content with a twin (same name, agency, description), so qmd
stores one vector per pair; both files still come back in search.
Vectors persist in `data/cache/`. Re-run the command after updating the corpus;
already embedded content is skipped. Retrieval combines BM25 and semantic vectors, RRF fusion
and TypeSafe Jev reranking.

**The agent does its own query expansion.** `SOUL.md` requires exactly one `mcp__qmd__query` per
turn carrying four typed `searches` (`lex`, `vec`, `vec`, `lex`) at `candidateLimit: 40` — which
bypasses the server's remote expansion, since the model already did that work. The first sub-query
gets double weight in the fusion, so `SOUL.md` tells the agent to spend its thought there and keep
it short. `query` and `searches` are mutually exclusive; sending both is rejected.

On macOS, prepare the runtime once:

```bash
brew install docker-compose
# Add /opt/homebrew/lib/docker/cli-plugins to cliPluginsExtraDirs in ~/.docker/config.json.
colima start --cpu 4 --memory 8
docker compose config --quiet
docker compose build indexer qmd datagov-mcp hermes
```

On networks with a corporate CA, export `SSL_CERT_FILE` to the host’s combined PEM
CA bundle before building or starting containers. Compose mounts that bundle as
`network_ca` for verified HTTPS; otherwise it uses `/etc/ssl/cert.pem`. Keep the host
bundle in place while containers run. No certificate verification is disabled.

Hermes exports every CLI session as markdown to `data/runs/cli/` on exit (the entrypoint traps
`EXIT`/`INT`/`TERM`). `state.db` itself lives on the `hermes-state` volume, so history survives
runs; the bind mount is what puts it on the host. The export is per-session-id rather than bulk,
because bulk `export` filters on `ended_at IS NOT NULL` and the run that just finished is still
open — it would be the one session always missing.

Hermes uses an init process and intentionally runs as root inside its CLI container.
Its internal gateway is not published; the supported `HERMES_ALLOW_ROOT_GATEWAY`
setting permits the current Hermes CLI to start it. The application checkout is
installed at `/opt/hermes`, outside the persistent `/root/.hermes` state volume.

Both backend ports bind to localhost. Only qmd and Hermes receive model credentials;
the dataset service receives only its optional data.gov.sg key. Because it execs
model-written pandas, it is the one service that runs non-root with `cap_drop: ALL`,
`no-new-privileges`, and memory/pid limits.

One-shot queries:

```bash
# find datasets
docker compose run --rm hermes hermes -z "which datasets cover dengue cases in Singapore?"

# get a number, with the code
docker compose run --rm hermes hermes -z \
  "average HDB resale price by flat type in 2024. show me the SQL and chart it."
```

Charts are written to `data/charts/`.

Operational commands:

```bash
docker compose ps
docker compose logs --tail 100 -f qmd datagov-mcp
docker compose restart qmd datagov-mcp
docker compose down  # preserves corpus, cache, charts, and named volumes
```

Do not use `down -v` if you want to retain Hermes history and qmd configuration.
The checked-in qmd configuration and Hermes config/SOUL are refreshed at startup.

### Configuring the tool surface

Declare it in `services/hermes/config.yaml`, not through `hermes tools`. Two reasons:

- The entrypoint copies that file over `$HERMES_HOME/config.yaml` on every start, so interactive
  edits do not survive the next `docker compose run`. `HERMES_KEEP_LOCAL_CONFIG=1` opts out for a
  session, at the cost of the repo copy no longer applying.
- `hermes tools` saves under `platform_toolsets.<platform>`, which is **per-surface**. Configuring
  it from the CLI writes `cli` only; `api_server` keeps its own defaults. Declared config applies
  to every surface at once.

**qmd is pinned ambient.** Hermes defers *every* MCP tool behind its `tool_search`/`tool_describe`/
`tool_call` bridge, so `mcp__qmd__query` — which `SOUL.md` requires on every question — cost a
discovery round trip before the first real call. `tools.tool_search.eager: [mcp__qmd__*]` makes it
ambient. The datagov analysis tools stay deferred on purpose: only questions that want a number
reach them, and the agent pulls them through the bridge when it does. `mcp_discovery_timeout` is
raised to 10s — the 1.5s default can miss a cold container on turn 1 and push the tools to turn 2.

`agent.disabled_toolsets` is the global switch — subtracted last, at tool granularity, after any
platform composite re-enables things. It takes the toolset names from `hermes tools --summary`
(`browser`, `image_gen`, `kanban`, …), and currently trims 71 built-in tools to **4** on the CLI
(`clarify`, `execute_code`, `web_search`, `web_extract`) and 3 on the API server — `clarify` is
CLI-only, correctly, since the API server has no user to ask. The MCP servers are unaffected: they
register under `mcp-qmd` / `mcp-datagov`, so to drop one of *their* tools use
`mcp_servers.<name>.tools.include`/`exclude` (exact names or globs, include wins) — `qmd` already
does this.

**`disabled_toolsets` alone does not close the `execute_code` sandbox.** `execute_code` exposes a
subset of Hermes tools to model-written Python over an RPC bridge, and nothing passes its per-call
`enabled_tools` filter — so it falls back to everything in `SANDBOX_ALLOWED_TOOLS`, which includes
`terminal`, `read_file`, `write_file`, `patch` and `search_files`. Disabling the `terminal` and
`file` toolsets removes their schemas from the model's context but leaves the tools reachable
through the sandbox. `code_execution.sandbox_tools` is the ceiling that makes the removal real:

```yaml
code_execution:
  sandbox_tools: [web_search, web_extract]   # null = every sandbox tool (the default)
```

It only ever narrows — a name outside `SANDBOX_ALLOWED_TOOLS` is dropped with a warning, `[]` means
no tool RPC at all, and the per-session schema advertises the same set so the model never reads
about a tool the bridge will refuse. Keep it in step with `disabled_toolsets`; the key is a
fork addition (`hermes-agent-TAP`), not upstream.

### Frontend

`docker compose up web` → http://localhost:3000. The first search pulls all ~470 list pages
(~12s); after that Next's `revalidate: 3600` makes it instant for an hour.

The whole site sits behind a login (`web/middleware.ts`). Users are one JSON file each under
`DATA_DIR/users`, holding profile and chat history together; the username is the filename, and
`USERNAME = /^[a-z0-9_-]{1,32}$/` is the path-traversal guard. The password is a shared constant
in `web/app/actions.ts` and the session cookie is unsigned — a prototype stance, marked as such
in the code.

`/chat` streams NDJSON from `web/app/api/chat/route.ts`, which is **a mock agent, not Hermes**.
Its header documents the event contract the page relies on (`thinking`, `tool`, `status`, `text`,
`error`) and how to map Hermes' `api_server` SSE onto it — including that `finish_reason: "length"`
with `iteration_budget_exhausted` means the text above it is usable. That route handler is the only
browser-side change, but a reliable swap also needs session isolation, stream failure handling and
startup checks — [`docs/frontend-hermes-deployment-plan.md`](docs/frontend-hermes-deployment-plan.md)
is the verified plan. `web/app/chat/toolLabel.ts` maps namespaced MCP tool names to the user-facing rail text;
run its check with `node --test app/chat/toolLabel.test.ts` from `web/`. Charts are served from
`/api/charts/<file>` out of the read-only `data/charts` mount.

## Tests

The API tests run against **live** data.gov.sg on purpose — the paging bug below is exactly the
kind of thing a fixture hides.

```bash
docker compose run --rm datagov-mcp python -m pytest test_server.py -v   # ~67; gateway test skips here, model keys belong to Hermes
docker compose run --rm indexer python test_corpus.py                    # 4 tests
cd web && node --test app/chat/toolLabel.test.ts                         # tool-name labels
```

Skip the network with `-m "not live"`. Exercise aggregation above the DuckDB memory
budget, including a profile assertion that disk spill occurred:

```bash
docker compose run --rm -e RUN_SPILL_TEST=1 datagov-mcp python -m pytest test_server.py -k large_query -v
```

## Verified Docker setup (26 October 2026)

- All four backend/CLI images build on Apple Silicon with Colima (4 CPUs, 8 GiB).
- Indexer: 4 tests pass; corpus refresh completes with 4,664 datasets.
- Dataset service: 65 tests pass, 2 skip because model credentials are intentionally absent.
- qmd MCP: HDB and dengue retrieval, remote expansion, and TypeSafe reranking work;
  status reports 4,664 documents and no vector index. Both services survive restart.
- Hermes: dengue catalog discovery works without downloading rows. The HDB analysis
  loads all 243,500 rows, filters 27,832 transactions in 2024, and returns
  averages, pandas code, and a chart in `data/charts/`.

BM25 still depends on shared keywords, and a long first sub-query dilutes the double weight the
fusion gives it. `SOUL.md` therefore caps retrieval at one four-way query per turn, keeps slot 1
tight, and allows exactly one retry — only when a call returns *zero* results. Thin-but-nonempty
results are a clarifying question, not another guess.

## Live evaluation (26 October 2026)

[`docs/hermes-live-evaluation.md`](docs/hermes-live-evaluation.md) audits three end-to-end runs
(COE prices after the May 2022 Cat-A rule change, 2024 MRT ridership, Punggol 4-room medians
2017–2024) with answers, tool transcripts and an independent recomputation script in
`docs/live-tests-2026-10-26/`. All three were numerically correct against the inspected inputs.
Verdict: **share with caveats** — two P1 cache defects, not arithmetic:

1. **A cached partial dataset is reported as complete.** `_frame` in `services/datagov-mcp/server.py`
   returns `(cached_frame, False)` whenever a parquet file exists, so `truncated=True` on first load
   becomes `truncated=False, note='complete'` on the second. Reproduced in isolation.
2. **Cache freshness is never checked.** The dataset ID is the only cache key; no fetch time or
   source `lastUpdatedAt` is stored, so live schema metadata can describe a newer source than the
   dataframe being analysed.

Re-run the arithmetic checks from the repository root:

```bash
docker compose exec -T datagov-mcp python - < docs/live-tests-2026-10-26/verify_answers.py
```

## API quirks worth knowing

All measured against production, all load-bearing in the code:

- **`links.next` is broken.** The cursor it returns (`idCursor[value]=N`) is ignored by the API,
  which re-serves page 1 forever. Following it silently gives you the same 10,000 rows repeatedly.
  We page with `&offset=N` instead; `test_live_offset_paging_is_not_broken` guards this.
- **`limit` caps at 10,000.** 20,000 or more returns HTTP 413.
- **A real `User-Agent` is mandatory.** The API 403s urllib's default UA, so stdlib `urllib` fails
  where `curl` and `httpx` succeed.
- **The dataset *list* endpoint already includes `name` and `description`**, so the indexer needs
  ~470 requests rather than one per dataset.
- **Source values remain strings** in the versioned Parquet cache. Use explicit SQL
  `TRY_CAST` and account for missing/invalid values. Legacy pandas calls retain numeric coercion.
- **Bulk downloads are preferred.** The service attempts initiate/poll, including a direct-poll
  fallback when initiate returns 404, streams the signed CSV to disk, and converts it with
  DuckDB. If bulk is unavailable, offset pages are written incrementally to Parquet. HTTP 413
  halves page size at the same offset. Transient failures have bounded retries.
- `columnMetadata` is keyed by opaque column ids — `order` gives display order, `metaMapping`
  holds the types. (`map` is only id → name.)

## Known limits

- Retrieval matches dataset names and descriptions, not row *values* — "dengue in Geylang" won't
  find the right dataset by the town name, since towns live in the rows.
- 535 of ~4,660 datasets (11%) publish no description, so they retrieve on name alone. The
  indexer prints this count on every run.
- The frontend's dataset search is a substring scan over the fetched list, not the qmd index. The
  chat page and its event contract exist, but `web/app/api/chat/route.ts` is still a mock —
  wiring it to Hermes' `api_server` is that one route handler.
- Web auth is prototype-grade: one shared password constant and an unsigned username cookie.
- A cached dataset is trusted unconditionally — neither its truncation flag nor its freshness is
  persisted or revalidated. See the two P1s in the live evaluation above.
- `run_pandas` execs model-written code in-process. The container is the sandbox, and what it
  actually enforces is: no model credentials (only the optional data.gov.sg key), non-root with
  `cap_drop: ALL` and `no-new-privileges`, `mem_limit: 2g`, `pids_limit: 256`, and only the cache
  and chart dirs mounted. Egress is **ordinary Docker networking, not restricted to data.gov.sg** —
  an allowlist would be separate work. Don't expose this to untrusted input without moving to a
  per-call subprocess with rlimits.
- Complete datasets are cached without a source-row cap. DuckDB uses 1.5 GiB memory, two threads,
  and disk spill under the existing cache mount. The DuckDB setting does not bound all
  process allocations; the container retains its 2 GiB hard limit. Disk exhaustion is an explicit failure.
  Legacy whole-dataset pandas calls remain memory-bound.

## SQL-first analysis

Inspect schema and coverage, then call `load_dataset`. Successful responses retain
`datasetId`, `rows`, `columns`, and `dtypes`, with `status`, `cached`, and `source` added.
The cache lives in `data/cache/parquet/v2`; old cache files are retained. Cached datasets
are snapshots; delete the specific v2 Parquet file to refresh it.

Call `run_sql(sql, dataset_ids)` over views named `dataset_0`, `dataset_1`, etc.:

```sql
SELECT town, AVG(TRY_CAST(resale_price AS DOUBLE)) AS average_price
FROM dataset_0
WHERE month LIKE '2024-%'
GROUP BY town
ORDER BY average_price DESC
```

The tool accepts one read-only SELECT/WITH and disables external access. Results include
columns, at most 100 rows, `truncated`, dataset mapping, and SQL. Aggregates always scan the
complete source. For charts or Python, supply `sql` to `make_chart` or `run_pandas`: its
result becomes `df`, with a hard 10,000-row limit. Show both SQL and Python in answers.
Failures return `status: error`, dataset IDs, stage, error code, retryability, and a sanitized
message. Let the service handle downloading; the agent must not improvise HTTP recovery.

After changes, rebuild/restart `datagov-mcp` and start a new Hermes session to refresh SOUL.
No cache deletion or additional container privileges are required.

## GeoJSON attribute analysis

The existing dataset tools accept CSV, single-sheet XLSX tables, and GeoJSON FeatureCollections. GeoJSON schema inspection
bulk-downloads and caches the complete file, so the first schema call can be slower. Each feature
becomes one row; properties keep their names and string values, with nested values encoded as JSON.
Missing values become SQL null. Numeric values use floating-point parsing: numeric spelling and
arbitrary decimal precision are not preserved; string identifiers keep leading zeros.

Geometry is JSON text in `__geojson_geometry`, its type is in `__geojson_geometry_type`, and the
optional feature ID is JSON text in `__geojson_id`. Schema samples omit geometry coordinates.
Feature counts are not necessarily counts of buildings or other real-world entities. SQL attribute
analysis is supported; spatial operations, CRS transformations, and maps are not.

GeoJSON caches use `data/cache/parquet/geojson-v1`, with format/version metadata and atomic
publication after complete validation. Existing CSV caches remain in `v2`. Both are snapshots,
without freshness checks. Ingestion streams two passes and bounded batches; memory still depends
on the largest individual feature. Property names with the reserved `__geojson_` prefix or
case-insensitive collisions are rejected. Geometry structure is checked, not topology.

Errors distinguish `INVALID_GEOJSON`, `UNSUPPORTED_FORMAT`, `DOWNLOAD_UNAVAILABLE`, and retryable
`INVALID_UPSTREAM_RESPONSE` (empty or invalid API JSON). GeoJSON never falls back to tabular paging.
Rebuild the datagov-mcp and hermes images, restart datagov-mcp, and start a fresh Hermes session; corpus
re-indexing and embedding are unnecessary.

## Supported dataset formats

| Format | Analysis support |
|---|---|
| CSV | Supported |
| GeoJSON | Feature properties and retained geometry JSON; no spatial operations |
| XLSX | Single-sheet tables only, with headers in row 1 |
| API | Unsupported; searchable but cannot be loaded for analysis |
| PDF | Unsupported; searchable but cannot be loaded for analysis |

XLSX schema inspection downloads and caches the complete workbook under `data/cache/parquet/xlsx-v1`.
Exactly one sheet is required, counting hidden sheets. Headers must be nonempty strings, unique
case-insensitively. Header spelling and whitespace are preserved. Blank data rows are skipped;
hidden/filtered rows and duplicates are included. Header-only tables are valid. Formulas, Excel
error cells, duration cells, ambiguous headers, and populated columns beyond the header are rejected.
Values are stored as strings, blanks as null, and dates/times as ISO text; Excel display formatting
is not retained. Text identifiers preserve leading zeros; numeric cell formatting does not.

Errors distinguish `INVALID_XLSX`, `UNSUPPORTED_WORKBOOK`, and `DOWNLOAD_UNAVAILABLE`. Ingestion
uses read-only workbook iteration, bounded Arrow batches, and atomic cache publication. Workbook
shared strings and styles still consume memory; the existing 2 GiB container limit applies.
Caches remain snapshots without freshness checks. Rebuild datagov-mcp and hermes, restart the
service, and start a fresh Hermes session; no corpus rebuild is required.
