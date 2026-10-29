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
| `services/qmd/entrypoint.sh` | `update` then `embed --timeout 0`, then gates on the pending count before serving. |
| `services/qmd/Dockerfile` | Build context is `./services/qmd` — qmd source is git-fetched from GitHub at `QMD_REPO_REF` (default `main`; the `ADD` of the GitHub API busts the cache when it moves). |
| `services/hermes/preflight.sh` | Gateway readiness. `--quick` is the healthcheck; bare is the startup check. Tests: `services/hermes/test/`. |
| `services/hermes/SOUL.md` | Agent behaviour. Prompt changes go here, never into Python. |
| `services/hermes/config.yaml` | Provider, tool surface, MCP wiring. Not `hermes tools`. |
| `services/hermes/entrypoint.sh` | Copies config/SOUL in, writes `.env`, exports session transcripts on exit. |
| `web/app` | Next.js browser + `/chat`. Dataset pages hit data.gov.sg directly. |
| `web/app/users.ts` | Per-user JSON store. `mutate()` is the ONLY write path — serialized, atomic. |
| `web/app/trace.ts` | `Step`, `Note`, `TraceItem`, `isNote`. Pure — no `node:fs`, so client components can import it. |
| `web/app/auth.ts` | `currentUser()`. Split from the store so its tests need no Next runtime. |
| `web/app/hermes.ts` | The only place that talks HTTP to the Hermes gateway (Runs API). |
| `web/app/turns.ts` | Event translation + reconciliation. Pure; type-only imports, so `node --test` runs it. |
| `web/app/runStore.ts` | Admission, keyed recovery, status reconciliation. |
| `web/app/api/chat/route.ts` | Admit one turn -> 202. The answer arrives on the events route. |
| `docs/hermes-live-evaluation.md` | Live audit of 3 runs + the two P1 cache bugs. Evidence in `docs/live-tests-2026-10-26/`. |
| `docs/frontend-hermes-deployment-plan.md` | The staged plan. Stages 1-8 are implemented; 9 (shared access) is not. |
| `docs/runbook.md` | Operator runbook: readiness, corpus refresh, state to preserve, unresolved turns. |
| `evals/scripts/eval.py` | Eval driver (host): init/validate/freeze/run/collect/import-references/packets/status. See `evals/README.md`. |
| `evals/scripts/run_hermes.py` | Eval runner, inside the `evals` compose service (`--profile eval`). Python twin of `runStore.ts` recovery rules. |
| `evals/scripts/grade.py` | LLM grader for every automated case in the frozen split. Needs `$GRADER_URL`/`$GRADER_KEY`. Resumable; `--check` runs a synthetic contract before live calls. |
| `evals/scripts/benchmark.py` | Offline report. Denominators come from the frozen split (plus 50 executions); never touches the network. |
| `evals/scripts/common.py` | Shared paths, atomic I/O, hashing, and stage validation. Every eval script imports this. |
| `evals/scripts/hermes_client.py` | Python twin of `web/app/hermes.ts` for the eval compose service. Never writes the bearer key. |

`data/` is generated and gitignored: `corpus/`, `cache/` (parquet + qmd sqlite + models),
`charts/`.

## Rules that matter here

- **The browser never holds a Hermes identifier.** `web/app/hermes.ts` is the only place that
  talks HTTP to the gateway; the session ID, run ID and bearer key never leave the server. Routes
  own app auth, the adapter owns the protocol. A client-chosen session could address another
  user's conversation.
- **`mutate()` is the only write path to a user file.** It serializes per user and re-reads the
  file inside the critical section, so two callers that both started from a stale object cannot
  drop each other's change. A mutex around a save whose callers already read stale data would not.
  Never hold it across a Hermes or model request. Process-local: one web process only.
- **Persist the turn, then dispatch — never the reverse.** The user message, the server-authored
  `Idempotency-Key` and the frozen dispatch payload are stored before `POST /v1/runs`, so a lost
  acceptance is recoverable by retrying that exact key. Minting a new key because a response was
  lost asks the question twice. The payload is frozen for the same reason: a profile edit between
  attempts changes the fingerprint and Hermes answers 409 instead of replaying.
- **A terminal event is saved before it is presented, and stream EOF is not success.** Without a
  terminal event the caller must reconcile by polling. `unknown` is not terminal — it blocks the
  chat until an operator acknowledges it, because the alternative is re-running an analysis that
  may have completed.
- **`_EXEC_LOCK` in `server.py` is load-bearing.** `redirect_stdout` and matplotlib's current
  figure are process-global, so two concurrent tool calls mix one answer's prints into another's
  and one `plt.close("all")` discards the other's chart. One live Hermes run does not mean one
  tool call at a time. `make_chart` holds it across the whole close/execute/save/cleanup sequence.
- **No retrieval code.** Hybrid search and reranking are qmd + Jev. If retrieval is wrong, fix
  `index.yml`, the corpus shape, or `SOUL.md` — do not write a reranker.
- **Behaviour is prose.** Model instructions belong in `SOUL.md`. Resist moving them into tools.
- **The agent expands its own queries.** `SOUL.md` sends one `mcp__qmd__query` per turn with four
  typed `searches` (`lex`, `vec`, `hyde`, `lex`); that bypasses qmd's remote expansion
  deliberately. Slot 1 gets double weight and is effectively decisive — the other slots don't
  rescue a miss. `lex` ANDs its terms, so a long slot 1 returns *zero*, not a worse ranking; a
  wrong agency name does the same. Never send `query` and `searches` together, and never pass
  `filter` (no `qmd.metadata` in the corpus, so it matches nothing).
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
- **`code_execution.sandbox_tools: []` is the real ceiling, and `[]` means it.** An empty list is
  read as "no tool RPC at all"; unset falls back to every tool in `SANDBOX_ALLOWED_TOOLS`,
  whatever `disabled_toolsets` says. Keep the two in step.
- **Only `web` publishes a port, on `127.0.0.1`.** The other services' mappings are commented out
  as diagnostics. The public edge is a Cloudflare tunnel to that port — never publish another service.
  The session cookie is HMAC-signed (`signSession`/`verifySession` in `users.ts`); `currentUser()`
  is the real check, the middleware only checks a cookie exists. The password is one shared
  `APP_PASSWORD`: fine for trusted testers, not for strangers. The three app secrets have public
  dev defaults in compose; the literal `API_SERVER_KEY` default must match in all three services.

## Tests

```bash
docker compose run --rm datagov-mcp python -m pytest test_server.py -v   # ~67, live API
docker compose run --rm indexer python test_corpus.py                    # 4
cd web && npm test                                                       # 79; no runner, Node strips types
sh services/hermes/test/test_preflight.sh                                # 13, no gateway needed
evals/.venv/bin/python -m pytest evals/tests -q                          # 74, no network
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
