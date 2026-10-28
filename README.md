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

Example questions:

- Which 5 HDB towns had the highest median resale price per square metre for 4-room flats in 2024?
- How did the number of HDB resale transactions above $1 million change annually between 2017 and 2024? Present the results in a line chart.
- In Census 2020, which planning areas had more residents aged 65 and above than residents aged 0–14?
- What is the Pearson correlation between monthly rainfall totals and the number of rainy days at Changi Climate Station from 2000 to 2024?
- Which datasets have block-level HDB information that I can join with resale transactions?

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

**Only two credentials need requesting:** `CUSTOM_KEY` (model endpoint) and `TYPESAFE_API_KEY`
(the Jev reranker). Email **jerryyangshaoern@gmail.com** for them. Everything else has a working
default, so the stack runs locally with just those plus `CUSTOM_URL` and `CUSTOM_MODEL` filled in.

Log in at `http://127.0.0.1:3000` with any username and the default password
**`datagov-demo-2026`**.

> **Before any Cloudflare/ngrok tunnel**, set `APP_PASSWORD`, `SESSION_SECRET` and
> `API_SERVER_KEY` in `.env`. The defaults are in this public repo: the password is known and the
> default session cookie can be forged by anyone.

| Variable | Notes |
|---|---|
| `TYPESAFE_API_KEY` | For qmd's Jev reranker. Required — **request this**. |
| `CUSTOM_URL` | The **OpenAI chat-completions base**: `https://api.openai.com/v1`. The client appends `/chat/completions` itself. |
| `CUSTOM_KEY` | Key for that endpoint. **Request this.** |
| `CUSTOM_MODEL` | Model id served by `CUSTOM_URL`. |
| `DATAGOV_API_KEY` | Optional. Higher rate limits. |
| `API_SERVER_KEY` | Optional (dev default). Bearer token between `web` and `hermes-api`. Override with `openssl rand -hex 32`; Hermes refuses a key under 16 characters. Distinct from `CUSTOM_KEY`. |
| `QMD_REPO_REF` | Optional. qmd revision the image fetches from GitHub. Defaults to `main` and rebuilds when it moves; pin a SHA to freeze. |
| `HERMES_REPO_REF` | Optional. Hermes revision the image installs. Defaults to `main` and rebuilds when it moves; pin a SHA to freeze. |
| `APP_PASSWORD` | Optional locally; defaults to `datagov-demo-2026`. Shared login password. **Set a long one (`openssl rand -base64 18`) before any tunnel** — it is then the only thing between the internet and the app, and logins are not rate-limited. |
| `SESSION_SECRET` | Optional locally (public dev default, so cookies are forgeable). Signs the session cookie; at least 32 characters: `openssl rand -hex 32`. Rotating it logs everyone out. |

**`CUSTOM_URL` feeds two services, and two model names ride along with it.** Compose maps
`CUSTOM_URL` to qmd's `QMD_BASE_URL` as well as Hermes' endpoint, so there's one host to set.
The model *names* are separate: `CUSTOM_MODEL` (Hermes' answers) and `models.provider.generate`
in [`services/qmd/index.yml`](services/qmd/index.yml) (qmd's query expansion) must both name
models the endpoint in `CUSTOM_URL` actually serves. Change the endpoint and you change all
three together, or query expansion fails while retrieval still looks healthy.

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

Both Dockerfiles `ADD` the GitHub API's `commits/main` response before cloning, so a plain build
refetches qmd and Hermes exactly when their `main` moved and reuses the cache otherwise.

A redeploy does not disturb the Cloudflare tunnel — the public URL survives a pull, rebuild and
restart, and only changes if the tunnel process itself dies.

Operating the stack — readiness, logs, corpus refresh, state to preserve, recovering an
unresolved turn — is in [`docs/runbook.md`](docs/runbook.md).

The qmd image fetches `https://github.com/mcxraider/qmd-TAP.git` during the Docker build,
including its remote-provider and TypeSafe support. No sibling checkout is needed.
`QMD_REPO_REF` selects the revision and defaults to `main`; pin a SHA in `.env` to freeze it. `models.provider.generate` in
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
