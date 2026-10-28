# WOG data.gov.sg Agent

An agent over every dataset on data.gov.sg, for Whole-of-Government officers. It does two things:

1. **Finds** the right datasets for a natural-language question — hybrid BM25 and vector search with remote query expansion
   over all ~4,660 dataset names and descriptions, reranked by TypeSafe Jev for precision.
2. **Answers** the question — downloads the chosen datasets, runs disk-backed SQL, optionally transforms or charts small results with pandas,
   and hands back the number *together with the code that produced it*.

Hermes is the execution engine, reachable two ways: a CLI TUI, and a gateway that the frontend
talks to over its native Runs API. The frontend is a data.gov.sg-lookalike dataset browser with a
login and a chat page, and the chat page is live — it admits a run, streams progress, and
survives a refresh without re-asking the question.

A live audit of three end-to-end runs, with independent recomputation and two P1 cache bugs, is in
[`docs/hermes-live-evaluation.md`](docs/hermes-live-evaluation.md).

## Try it without installing anything

| | |
|---|---|
| **URL** | https://trailers-countries-cells-breaking.trycloudflare.com |
| **Password** | `EPvEMIVawXhAHJnlJ-ixOXFStqEwH63r` |
| **Username** | anything you like (`[a-z0-9_-]`, up to 32 chars) — it just names your own chat history |

Ask it something like *"average HDB resale price by flat type in 2024, show me the SQL"* or
*"which datasets cover dengue cases in Singapore?"*.

Caveats, because this is a Cloudflare Quick Tunnel to a laptop: no uptime guarantee, and Quick
Tunnels don't support Server-Sent Events, so the live progress rail may stall even while the
answer is being computed — the answer still lands on refresh. If the URL is dead the tunnel was
restarted; email me (below) and I'll send the new one, or run it locally with the commands under
[Run](#run).

## Key features

- **Retrieval over all ~4,660 datasets.** BM25 + persisted vectors + RRF fusion + TypeSafe Jev
  reranking, with the agent doing its own query expansion — one query per turn carrying four
  typed sub-searches. No retrieval code of our own.
- **Answers come with the code that produced them.** DuckDB SQL runs over the complete dataset
  (1.5 GiB budget, disk spill), pandas and matplotlib handle small results, and the answer shows
  both the SQL and the Python rather than just a number.
- **Four formats.** CSV, GeoJSON feature attributes, and single-sheet XLSX load for analysis;
  API and PDF datasets are searchable but not loadable, and say so.
- **A chat that survives a refresh.** The turn and a frozen dispatch payload are persisted under
  a server-authored `Idempotency-Key` *before* the run is created, so a lost response is
  recovered by replay instead of by asking the model the same question twice. An outcome Hermes
  can't resolve blocks the chat for an operator rather than silently re-running an analysis.
- **The browser never holds a Hermes identifier.** Session ID, run ID and gateway key stay
  server-side; a client-chosen session would be able to address another user's conversation.
- **A data.gov.sg-lookalike dataset browser** in front of it all, behind a shared-password login.
- **A 50-case eval harness** (`evals/`) with an LLM grader, resumable runs and an offline report,
  plus a [live audit of three end-to-end runs](docs/hermes-live-evaluation.md) with independent
  recomputation of the arithmetic.
- **Blast radius kept small.** Only the web container publishes a port, and only on `127.0.0.1`.
  The service that execs model-written pandas holds no model credentials and runs non-root with
  `cap_drop: ALL`, `no-new-privileges`, and memory and PID limits.

## Architecture

```
indexer ──writes──> data/corpus/*.md ──indexed by──> qmd (MCP :8181)
   (data.gov.sg list API)                            BM25 + vectors + RRF + Jev rerank
                                                           │  4 typed searches per turn
                                          hermes-api (gateway) ── gpt-6.1-sol
                                          hermes      (CLI TUI) └─> data/runs/cli/*.md
                                                       │
                                               datagov-mcp (MCP :8000)
                                               bulk download · DuckDB · pandas · matplotlib

web (127.0.0.1:3000) ── dataset browser (direct to data.gov.sg)
   │                  + /chat
   └── POST /v1/runs · GET status/events · POST stop ──> hermes-api
```

| Service | What it is |
|---|---|
| `indexer` | One-shot job. Pages the dataset list API and writes one markdown file per dataset. ~12s for ~4,660 datasets. |
| `qmd` | [qmd](https://github.com/mcxraider/qmd-TAP) over that corpus, served as an MCP server. Jev does the reranking — we write no reranking code. |
| `datagov-mcp` | Python MCP server: `get_dataset_schema`, `load_dataset`, `run_sql`, `run_pandas`, `make_chart`. |
| `hermes-api` | The same image running `hermes gateway run`. This is what the browser's chat talks to. Its own state volume, so an API session and a CLI session are never two writers on one transcript. |
| `hermes` | [hermes-agent](https://github.com/mcxraider/hermes-agent-TAP) CLI, pointed at both MCP servers. Behaviour lives in `services/hermes/SOUL.md`; tool surface in `config.yaml`. Transcripts export to `data/runs/cli/` on exit. |
| `web` | Next.js browser + chat UI, and the authenticated backend for it. Dataset pages call data.gov.sg directly; the chat page admits runs against `hermes-api`. It owns application users, chat ownership and display history; Hermes owns the execution transcript. |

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

**Don't hunt for the credentials.** Two of them aren't mine to publish and the rest you'd only
be generating by hand. Email **jerryyangshaoern@gmail.com** and I'll send a filled-in `.env`
you can drop straight into the repo root.

The two that must be requested are `CUSTOM_KEY` (model endpoint) and `TYPESAFE_API_KEY` (the Jev
reranker). The three app secrets — `API_SERVER_KEY`, `SESSION_SECRET`, `APP_PASSWORD` — you can
generate yourself with `openssl rand -hex 32`; nothing outside this stack knows them.

| Variable | Notes |
|---|---|
| `TYPESAFE_API_KEY` | For qmd's Jev reranker. Required — **request this**. |
| `CUSTOM_URL` | The **OpenAI chat-completions base**: `https://api.openai.com/v1`. The client appends `/chat/completions` itself. |
| `CUSTOM_KEY` | Key for that endpoint. **Request this.** |
| `CUSTOM_MODEL` | Model id served by `CUSTOM_URL`. |
| `DATAGOV_API_KEY` | Optional. Higher rate limits. |
| `API_SERVER_KEY` | Bearer token between `web` and `hermes-api`. `openssl rand -hex 32`. Hermes refuses to start the API server on a key under 16 characters, so a placeholder fails closed. Distinct from `CUSTOM_KEY`. |
| `QMD_REPO_REF` | qmd revision the image fetches from GitHub. Defaults to a pinned commit SHA; a branch name follows its tip. |
| `HERMES_REPO_REF` | Hermes revision the image installs. A branch name follows its tip; pin a commit SHA for a reproducible build. |
| `APP_PASSWORD` | Shared login password for the web app. Required; an unset value rejects every login. Use a long one (`openssl rand -base64 18`) — behind a tunnel it is the only thing between the internet and the app, and logins are not rate-limited. |
| `SESSION_SECRET` | Signs the session cookie. Required, at least 32 characters: `openssl rand -hex 32`. Rotating it logs everyone out. |

**`CUSTOM_URL` feeds two services, and two model names ride along with it.** Compose maps
`CUSTOM_URL` to qmd's `QMD_BASE_URL` as well as Hermes' endpoint, so there's one host to set.
The model *names* are separate: `CUSTOM_MODEL` (Hermes' answers) and `models.provider.generate`
in [`services/qmd/index.yml`](services/qmd/index.yml) (qmd's query expansion) must both name
models the endpoint in `CUSTOM_URL` actually serves. Change the endpoint and you change all
three together, or query expansion fails while retrieval still looks healthy.

### Free public URL through Cloudflare Quick Tunnel

Current temporary URL: **https://trailers-countries-cells-breaking.trycloudflare.com**.
This URL belongs to the currently running tunnel; it changes when that tunnel is restarted.

After starting the app/container, check http://127.0.0.1:3000, then run this on the Mac
in a separate terminal:

```bash
brew install cloudflared  # one-time installation
cloudflared tunnel --url http://127.0.0.1:3000
```

Open the HTTPS `trycloudflare.com` URL printed by the command. No purchased domain or DNS
configuration is needed. Keep the tunnel process running and the Mac awake.
Use `127.0.0.1` explicitly: on this Mac, `localhost` can reach a different IPv6 service.

Pushing to `main`, pulling updates, rebuilding images, or restarting containers does not require
a new tunnel or URL, provided the tunnel process stays running and the app returns on host port
3000. Requests may fail briefly while the app restarts. Run the tunnel command again only if
the tunnel stops or the Mac reboots, then use its newly printed URL. This Quick Tunnel is a
separate process from the installed named-tunnel service; that service does not restart it.

Quick Tunnels are for testing, have no uptime guarantee, and do not support Server-Sent Events
(SSE), which may affect chat progress streaming. See the
[Cloudflare Quick Tunnel documentation](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
and [runbook](docs/runbook.md#exposing-it-through-cloudflare-quick-tunnel).

## Run

Everything runs in Docker. From a clean machine, in order:

```bash
# 1. Container runtime (macOS, one-time). 4 CPUs is not optional — see below.
brew install colima docker docker-compose
colima start --cpu 4 --memory 8 --disk 60

# 2. Credentials
cp .env.example .env     # fill it in, or drop in the one I email you

# 3. Build and start the whole stack. First boot: 10-15 minutes.
docker compose up --build -d --wait --wait-timeout 1800

# 4. Watch the slow part while you wait
docker compose logs -f qmd

# 5. Open it
open http://127.0.0.1:3000
```

Compose brings up the indexer, qmd, the dataset service, the Hermes gateway and the web app in
dependency order and waits for each to be healthy. `--wait-timeout 1800` is the first-boot
budget; without it compose gives up before qmd is ready.

**First boot takes 10-15 minutes**, almost all of it qmd: it downloads a tokenizer and embeds
~4,660 documents before it will serve. That is deliberate — see the embedding note below. A warm
`data/cache/` starts in seconds.

Use `127.0.0.1`, not `localhost` — on some machines `localhost` resolves to an IPv6 address the
container isn't listening on.

Two services sit behind compose profiles and do **not** start with `up`: the CLI TUI (`cli`) and
the eval runner (`eval`).

```bash
docker compose run --rm hermes         # interactive agent in the terminal
```

### What it needs from your machine

| | Requirement |
|---|---|
| **CPU** | 4 cores. Colima's default of 2 makes the first-boot embedding pass painfully slow. |
| **RAM** | **8 GiB to the Docker/Colima VM.** `datagov-mcp` is hard-capped at 2 GiB (`mem_limit`), DuckDB budgets 1.5 GiB inside that and spills to disk beyond it; qmd's embedding pass is the other peak. 8 GiB leaves headroom for the five containers plus the Next.js build. |
| **Disk** | **~15 GiB free.** Roughly 8 GiB of images across the five services, plus `data/` — about 420 MiB warm (`data/cache` ~400 MiB of parquet, the sqlite index and the embedding tokenizer; `data/corpus` ~19 MiB of markdown). The parquet cache grows as questions are asked, since each analysed dataset is cached whole. |
| **Network** | The build fetches qmd and Hermes from GitHub. At runtime: data.gov.sg, the model endpoint in `CUSTOM_URL`, and TypeSafe. |
| **Time** | 10-15 min first boot; seconds on a warm `data/cache/`. |

Measured on Apple Silicon with Colima at 4 CPUs / 8 GiB (see [Verified Docker
setup](#verified-docker-setup-26-october-2026)). The image total is approximate.

### Redeploying

`./deploy.sh` is how this prototype was deployed on every change during development — it is the
routine path, not a one-off script:

```bash
./deploy.sh
```

It pulls `main` (fast-forward only), validates the compose file, builds, recreates changed
services with `up --wait` (1800s, for qmd's embed), prints `docker compose ps`, and prunes
dangling images only — `-a` would drop the `cli` and `eval` profile images. It stops on the first
failure and does **not** roll back.

One catch: Hermes builds from a cached fetch of `HERMES_REPO_REF`, so picking up new Hermes
commits needs a pinned SHA in `.env` or `docker compose build --no-cache hermes-api` first.

A redeploy does not disturb the Cloudflare tunnel — the public URL survives a pull, rebuild and
restart, and only changes if the tunnel process itself dies.

Operating the stack — readiness, logs, corpus refresh, state to preserve, recovering an
unresolved turn — is in [`docs/runbook.md`](docs/runbook.md).

The qmd image fetches `https://github.com/mcxraider/qmd-TAP.git` during the Docker build,
including its remote-provider and TypeSafe support. No sibling checkout is needed.
`QMD_REPO_REF` selects the revision and defaults to a pinned commit; change it in `.env`
and rebuild qmd to upgrade. `models.provider.generate` in
`services/qmd/index.yml` selects the query-expansion model. Compose maps `CUSTOM_KEY` to
`QMD_API_KEY` and `CUSTOM_URL` to `QMD_BASE_URL` — the entrypoint substitutes the latter into
`index.yml`'s `${QMD_BASE_URL}` placeholder, so there is no second copy of the endpoint to keep
in sync. Hermes keeps using `CUSTOM_MODEL` for answers.
The qmd build uses the fetched revision’s frozen `bun.lock`. Hermes installs from
`https://github.com/mcxraider/hermes-agent-TAP.git`, explicitly selected by the
Compose build argument; it does not copy the local Hermes checkout.

The entrypoint runs `qmd update` to ingest metadata into SQLite/FTS, then `qmd embed --timeout 0`,
then serves MCP — in that order, and it will not serve if embedding did not finish.

That gate is the point. With no vectors, qmd silently **drops** the `vec` and `hyde` slots that
`SOUL.md` sends on every query: no warning, no flag in the response, just a two-slot ranking that
reads like a normal result. Nor is the exit code enough to detect it — `qmd embed` exits 0 when
its session cap expires, when every chunk fails against the embeddings API, and when another embed
holds the lockfile. So the entrypoint checks the pending count instead, and `--timeout 0` removes
the 30-minute cap that would otherwise truncate the first run.

Embedding is incremental by content hash, so a corpus refresh re-embeds only what changed and a
restart costs nothing. The corpus is embedded with `text-embedding-3-small` at 1,536 dimensions. On
26 October 2026, all 4,664 documents produced 4,633 chunks in 4m 22s, with none
pending. 84 datasets share content with a twin (same name, agency, description), so qmd
stores one vector per pair; both files still come back in search.
Vectors persist in `data/cache/`. Retrieval combines BM25 and semantic vectors, RRF fusion
and TypeSafe Jev reranking.

**The agent does its own query expansion.** `SOUL.md` requires one `mcp__qmd__query` per turn
carrying four typed `searches` (`lex`, `vec`, `hyde`, `lex`) at `candidateLimit: 40` — which
bypasses the server's remote expansion, since the model already did that work. The first sub-query
gets double weight in the fusion, and measured against this index it is close to decisive: the
other three slots do not rescue a slot-1 miss. So `SOUL.md` spends its rules there — keep it to
two or three words, no agency name unless the officer gave one, because `lex` ANDs its terms and a
long slot 1 matches *nothing* rather than degrading. One retry is allowed when the results come
back plausible but wrong, and it must reshape slot 1. `query` and `searches` are mutually
exclusive; sending both is rejected. Don't pass `filter` — the corpus has no filterable metadata,
so it silently returns nothing.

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

**Only `web` publishes a port, and only on `127.0.0.1`.** qmd, the dataset service and the gateway
are reachable only on the compose network; their host port mappings are commented out in
`docker-compose.yml` as diagnostics. That is not incidental hardening: the app's login is a shared
password (`APP_PASSWORD`), so binding it to `0.0.0.0` would expose it to the network. Stage 9
of the deployment plan is what has to happen before widening access.

Only qmd and Hermes receive model credentials; the dataset service receives only its optional
data.gov.sg key, and no secret reaches a `NEXT_PUBLIC_` variable. Because it execs model-written
pandas, the dataset service is the one that runs non-root with `cap_drop: ALL`,
`no-new-privileges`, and memory/pid limits.

`gateway.api_server.max_concurrent_runs: 1` caps the gateway at one analysis at a time; the source
default is 10, which here would mean ten concurrent DuckDB connections at 1.5 GiB each against a
2 GiB container. A second simultaneous question gets a clear "the agent is busy" rather than
queueing. The cap does not cover a CLI run sharing the same dataset service — run one or the other.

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

`platform_hints.<platform>.replace` substitutes the generic "this is a plain-text API" assumption that Hermes injects for API surfaces. The current config sets it for `api_server` to point at the rendering contract in `SOUL.md`. It is the right place to correct mismatches between what the model assumes about its output medium and what the browser actually renders.

`agent.disabled_toolsets` is the global switch — subtracted last, at tool granularity, after any
platform composite re-enables things. It takes the toolset names from `hermes tools --summary`
(`browser`, `image_gen`, `kanban`, …). Current config disables built-in web and code execution;
the CLI keeps clarification and the two MCP services. API runs use the declared MCP surface
and discovery bridges. The MCP servers are unaffected: they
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
  sandbox_tools: []   # no tool RPC; unset/null falls back to the default tools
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
`USERNAME = /^[a-z0-9_-]{1,32}$/` is the path-traversal guard. The password is one shared
`APP_PASSWORD` and the session cookie is HMAC-signed with `SESSION_SECRET`, so a forged
`user=<name>` cookie resolves to nobody. `currentUser()` is the real check; the middleware only
checks that a cookie exists. Fine for trusted testers — per-user passwords come before strangers.

`/chat` is live against `hermes-api`, through the native Runs API. The browser never sees a Hermes
identifier or the gateway key: it posts `{chatId, requestId, message}` and reads NDJSON back.

| Module | Responsibility |
|---|---|
| `web/app/users.ts` | The per-user JSON store. `mutate()` is the only write path — serialized per user, reading the file *inside* the critical section, publishing by `rename`. Two tabs can no longer drop each other's turn. |
| `web/app/hermes.ts` | The only place that talks HTTP to the gateway. Owns the bearer key, timeouts and error classification. |
| `web/app/turns.ts` | Event translation and reconciliation. Pure, with type-only imports, so `node --test` drives it without Next. |
| `web/app/runStore.ts` | Admission, keyed recovery, status reconciliation. |

The sequence that makes a refresh safe: the user message and a frozen dispatch payload are stored
**before** any run is created, under a server-authored `Idempotency-Key`. A lost acceptance
response is recovered by retrying that exact key, which Hermes replays to the original run rather
than starting a second one within the bounded recovery window. Uncertain admissions older than
23 hours stay blocked for operator reconciliation. The browser's text is
provisional throughout; the authoritative answer is the terminal snapshot, saved server-side
*before* it is presented.

| Route | What it does |
|---|---|
| `POST /api/chats` | Create an owned live chat and allocate its Hermes session ID server-side |
| `POST /api/chat` | Persist and admit one turn; 202 with app turn identity |
| `GET /api/chats/<id>/run` | Reconcile the current turn — recovers an uncertain admission, never re-asks |
| `GET /api/chats/<id>/events` | Observe the owned turn; Hermes SSE in, app NDJSON out |
| `POST /api/chats/<id>/stop` | Request Stop for the owned current turn |
| `POST /api/chats/<id>/resolve` | Acknowledge an `unknown` outcome so the session unblocks |

Chats created before this existed have no Hermes session, so they are display-only: readable, with
an explicit action to start a fresh chat. Silently continuing one would mean asking Hermes to
answer from a transcript it never had.

An outcome Hermes cannot resolve (`unknown`, after a backend restart mid-turn) **blocks the chat**
rather than resolving itself — the alternative is re-running an analysis that may have completed.
The browser offers Recheck and an explicit acknowledgement; see [`docs/runbook.md`](docs/runbook.md).

`web/app/chat/toolLabel.ts` maps namespaced MCP tool names to the user-facing rail text. Charts are
served from `/api/charts/<file>` out of the read-only `data/charts` mount; a missing file renders as
an explanation rather than a loader that never finishes.

## Tests

The API tests run against **live** data.gov.sg on purpose — the paging bug below is exactly the
kind of thing a fixture hides.

```bash
docker compose run --rm datagov-mcp python -m pytest test_server.py -v   # ~71; gateway test skips here, model keys belong to Hermes
docker compose run --rm indexer python test_corpus.py                    # 4 tests
cd web && npm test                                                       # 72; store, adapter, SSE, turn lifecycle
sh services/hermes/test/test_preflight.sh                                # 14; readiness-check scenarios
python3 services/hermes/test/test_preflight_mcp.py                        # 4; MCP tool-result checks
evals/.venv/bin/python -m pytest evals/tests -q                          # 72, no network
```

`npm test` is `node --test 'app/**/*.test.ts'` — no runner, Node strips the types. It covers the
paths that decide whether a question can be asked twice: concurrent writes to one user file, split
SSE frames and split UTF-8 characters, duplicate and out-of-order event sequences, a lost
admission response, a payload edited between retries, replay truncation, and every terminal status.
The preflight check runs against a `curl` shim, so it needs no gateway and no socket.

Skip the network with `-m "not live"`. Exercise aggregation above the DuckDB memory
budget, including a profile assertion that disk spill occurred:

```bash
docker compose run --rm -e RUN_SPILL_TEST=1 datagov-mcp python -m pytest test_server.py -k large_query -v
```

## Verified Docker setup (26 October 2026)

- All four backend/CLI images build on Apple Silicon with Colima (4 CPUs, 8 GiB).
- Indexer: 4 tests pass; corpus refresh completes with 4,664 datasets.
- Dataset service: 69 tests pass, 2 skip (missing model credentials and opt-in spill coverage).
- qmd MCP: HDB and dengue retrieval, remote expansion, and TypeSafe reranking work;
  cold startup indexes 4,664 documents and embeds 4,633 chunks from 4,622 unique documents;
  retained startup reuses the embeddings.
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
  find the right dataset by the town name, since towns live in the rows. Column names are just as
  unmatchable: the schema isn't indexed, so "floor area" or "remaining lease" in a query buys
  nothing.
- 535 of ~4,660 datasets (11%) publish no description, so they retrieve on name alone. The
  indexer prints this count on every run. In practice the title-only share is far higher: ~2,300
  SingStat entries carry nothing but a `Source:` line and a tablebuilder URL, and some
  descriptions are pure caveats rather than a summary of the contents.
- `mcp__qmd__query`'s `filter` parameter is unusable here. It filters on `qmd.metadata`
  frontmatter, which the corpus doesn't emit (`qmd collection metadata datagov` reports none), so
  any filter matches zero documents. `agency` and `format` are still matchable as ordinary lex
  text. `-GEOJSON` in a lex slot is the practical way to keep the 567 map layers out of a
  non-spatial result — a title-text heuristic, since the marker is inconsistent.
- The frontend's dataset search is a substring scan over the fetched list, not the qmd index.
- Recovery is bounded by Hermes' retention, not unlimited. Event replay holds at most 1,000
  entries per run and does not survive a gateway restart; keyed admission and status are durable
  for 24 hours after the last update. An outage longer than that leaves a turn that must be
  reconciled by hand — see the runbook. This is bounded recovery, not exactly-once execution
  across arbitrary crashes.
- Web auth is prototype-grade: one shared `APP_PASSWORD` and an HMAC-signed session cookie — no per-user credentials.
- A dataset cache hit proves **completeness but not freshness**. Ingestion writes to a temporary
  directory and publishes with one `os.replace`, so a failed or truncated download leaves no file
  to find — the historical truncated-cache P1 is closed. Nothing revalidates against the source,
  though: `load_dataset` reports `cachedAt` so an answer can be honest about it, and deleting
  `data/cache/parquet` forces a reload. Revalidating on `lastUpdatedAt` would cost one metadata
  call per load and has not been done.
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

## Stage 8 acceptance (27 October 2026)

The local acceptance matrix passed, including cold startup, real HDB arithmetic, ownership,
restart recovery and deterministic browser failure controls. See the
[acceptance report](docs/stage8-acceptance-2026-10-26/README.md) for evidence and repairs.
Stage 9 remains required before shared or untrusted access.
