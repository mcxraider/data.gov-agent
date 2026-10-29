# WOG data.gov.sg Agent

**Demo video:** [Open the demonstration video folder on Google Drive](https://drive.google.com/drive/folders/1xUvIWPGqde-1cMowNWdA4K6p3arxyyeH?usp=sharing). Open the recording inside the folder to watch the application in operation; this link opens the folder rather than playing the video directly.

**An agent layer over the existing data.gov.sg discovery and analysis workflow, helping public-sector officers turn a question into a source-backed answer.**

## Problem and intended users

A policy question rarely arrives as a dataset name. An officer might ask whether older HDB estates have older residents, whether bus ridership has recovered to pre-COVID levels, or how rainfall per rainy day has changed. Answering requires more than finding a page: someone must identify the right series, inspect its fields and coverage, reconcile definitions, download the relevant files, calculate the measure, and explain what the evidence supports.

The target users are policy officers and analysts preparing initial research, briefs and data requests, with data scientists able to inspect the calculation. The bottleneck addressed here is the handoff between **discovering public data and using it correctly**. For example, estate age and resident age come from different sources; a building contract town is not automatically a planning area or constituency; a change after a policy date does not establish that the policy caused it. A plausible dataset title alone cannot settle these questions.

The product adds an **agent layer to a website people already use**. Dataset search, browsing and source inspection remain available; an officer can ask a question, inspect the selected datasets, request an analysis or chart, and continue with a follow-up. This repository demonstrates that integration in a Next.js reproduction of the data.gov.sg browsing experience backed by live public APIs. It is an independent prototype, not a modification of the official website or an endorsed government service.

The scope is public-data discovery and exploratory analysis. The intended benefit is to reduce the manual steps needed to reach a checkable first answer while preserving the source trail. Time savings and decision quality have not been measured. The agent does not replace statistical review, establish causality, or turn an unavailable real-time measure into a known fact.

## Representative workflows

These examples come from the [50-question evaluation set](evals/data/questions.json); they describe the work the system is intended to support, not claims that every case passes.

| Officer's question | Work the agent needs to do |
|---|---|
| Which datasets would help me study whether older HDB estates have older residents? | Find complementary housing and demographic sources; explain the available geographic units and join constraints before drawing a relationship. |
| How has the median 4-room resale price in Punggol changed from 2017 to 2024? | Select the relevant period files, filter transactions, calculate annual medians, and disclose the date basis and changing transaction mix. |
| Has bus ridership recovered to pre-COVID levels? | Make the comparison period explicit, inspect the ridership definition and latest coverage, and compare like with like. |
| What was the average rainfall per rainy day at Changi from 2015 to 2024? | Combine compatible monthly series and distinguish total rainfall divided by rainy days from an unweighted average of monthly ratios. |
| How many pigeon complaints did town councils receive, or what will resale prices be next year? | Check whether published data can support the request, disclose gaps, and avoid inventing counts or forecasts. |

## Evaluation results

**45 of 50 curated cases passed (90%) after AI adjudication**, with all 50 runs completed, five failures and no unresolved judgments. Model-generated reference answers were produced using the **Claude Code harness with Claude Opus 5.5 at high effort and full internet access**; `gpt-6.1-sol` at high reasoning effort graded the answers. Initial grading gave 39 passes and six unresolved cases; two Codex subagents checked official evidence and resolved all six as passes. The five failures were also reviewed and retained.

This is encouraging evidence for the prototype's dataset discovery and analysis workflow, with clear limits: the score covers **text correctness, not chart images**, and comes from a small, model-assisted benchmark. General internet search is disabled, limiting access to API documentation and licence guidance; full-catalogue counting and a dataset retrieval miss also caused incomplete answers. One failure additionally reflects a grader-only freshness cutoff that Hermes was not told about. Informal policymaker feedback is separate from the score.

See the [benchmark report](evals/benchmark-report.md) for the method, evidence-backed adjudications, failure analysis and reproducibility limits, the [sanitised evidence bundle](evals/evidence/tap-eval-001/README.md) for all 50 answer pairs and judgments, and the [evaluation pipeline](evals/README.md) for the commands.

## Try it without installing anything

| | |
|---|---|
| **URL** | 👉 [Try it live](https://volant-harriett-louder.ngrok-free.dev/) |
| **Password** | `datagov-demo-2026` |
| **Username** | anything you like (`[a-z0-9_-]`, up to 32 chars) — it just names your own chat history |

> **ngrok safety page:** the first visit shows a warning page — click **Visit Site** to continue.

> **Starting a chat:** click the **Agent** button (bottom-left of the chat box) before pressing **Send** to route your message to the agent.

Example questions:

```text
Which 5 HDB towns had the highest median resale price per square metre for 4-room flats in 2024?
How did the number of HDB resale transactions above $1 million change annually between 2017 and 2024? Present the results in a line chart.
In Census 2020, which planning areas had more residents aged 65 and above than residents aged 0–14?
What is the Pearson correlation between monthly rainfall totals and the number of rainy days at Changi Climate Station from 2000 to 2024?
Which datasets have block-level HDB information that I can join with resale transactions?
```

Or ask the agent to suggest questions for you:

```text
Give me 5 interesting questions I could ask about Singapore data on data.gov.sg.
```

This demo runs through an ngrok tunnel to a laptop, so availability depends on the laptop, container runtime and tunnel. If it is unavailable, contact me (below) or run the application using [Run](#run).

---

The AI is responsible for query interpretation, dataset selection, tool sequencing, SQL/Python generation and explanation. Retrieval provides candidate evidence; tools inspect and calculate against actual data. This is a multi-step analysis workflow rather than a single model response attached to a search box.

## Key features

- **Retrieval over all ~4,660 datasets.** BM25 + persisted vectors + RRF fusion + TypeSafe Jev
  reranking, with the agent doing its own query expansion — one query per turn carrying four
  typed sub-searches. No retrieval code of our own.
- **Answers grounded in executed calculations.** DuckDB SQL aggregates source rows from disk
  (1.5 GiB budget, disk spill); pandas and matplotlib handle small results. Answers link their
  datasets and explain relevant exclusions. SQL/Python is shown when requested or when the
  user profile specifies a data scientist; policy officers receive concise prose.
- **Three analysable formats.** CSV, GeoJSON feature attributes, and single-sheet XLSX load for analysis;
  API and PDF datasets are searchable but not loadable, and say so.
- **A chat that survives a refresh.** The turn and a frozen dispatch payload are persisted under
  a server-authored `Idempotency-Key` *before* the run is created, so a lost response is
  recovered by replay instead of by asking the model the same question twice. An outcome Hermes
  can't resolve blocks the chat for an operator rather than silently re-running an analysis.
- **The browser never holds a Hermes identifier.** Session ID, run ID and gateway key stay
  server-side; a client-chosen session would be able to address another user's conversation.
- **A data.gov.sg-lookalike dataset browser** in front of it all, behind a shared-password login.
- **A 50-question evaluation pipeline** (`evals/`) with resumable runs, model-assisted
  reference grading and offline reporting. The completed benchmark scored 45/50 after AI adjudication;
  original grades and per-case evidence are published in the [evidence bundle](evals/evidence/tap-eval-001/README.md).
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
| `qmd` | [qmd](https://github.com/mcxraider/qmd-TAP) over that corpus, served as an MCP server. Jev does the reranking — we write no reranking code. qmd is an open-source project forked and enhanced for this submission: changes include corpus-aware embedding configuration, entrypoint hardening for cold-start reliability (pending-count gate, `--timeout 0`), and index configuration tuned for single-document-per-dataset retrieval. |
| `datagov-mcp` | Python MCP server: `get_dataset_schema`, `load_dataset`, `run_sql`, `run_pandas`, `make_chart`. |
| `hermes-api` | The same image running `hermes gateway run`. This is what the browser's chat talks to. Its own state volume, so an API session and a CLI session are never two writers on one transcript. |
| `hermes` | [hermes-agent](https://github.com/mcxraider/hermes-agent-TAP) CLI, pointed at both MCP servers. Behaviour lives in `services/hermes/SOUL.md`; tool surface in `config.yaml`. Transcripts export to `data/runs/cli/` on exit. hermes-agent is an open-source project forked and adapted for this submission: the agent behaviour (`SOUL.md`), tool surface (`config.yaml`), and MCP wiring were written specifically for the data.gov.sg use case; the entrypoint was extended to manage config injection, session transcript export, and gateway readiness. |
| `web` | Next.js browser + chat UI, and the authenticated backend for it. Dataset pages call data.gov.sg directly; the chat page admits runs against `hermes-api`. It owns application users, chat ownership and display history; Hermes owns the execution transcript. |

**Why markdown?** qmd indexes markdown files, so "RAG over dataset metadata" is just one `.md`
per dataset in a directory. qmd owns the index and embedding pipeline; this application does not maintain a separate vector database or retrieval implementation.

**One dataset = one chunk.** Each file is only the dataset's name and description, so a document
*is* a dataset. Jev then reranks whole datasets rather than fragments of them. Frontmatter carries
`agency` and `format` only for document context, rather than redundant identifiers — qmd embeds
frontmatter verbatim, so the dataset ID (already the filename), the name (already the heading) and
the last-updated timestamp were noise in the vector and have been dropped.

## Design choices and model rationale

| Choice | Rationale and tradeoff |
|---|---|
| **Hermes as the agent runtime; MCP for retrieval and analysis** | Reuse tool orchestration and execution history, while keeping dataset HTTP and conversion logic in a small dedicated service. The tradeoff is dependence on external runtime behaviour and its recovery/retention contract. |
| **qmd hybrid retrieval and TypeSafe Jev reranking** | Officers' language and publishers' titles differ. Lexical search preserves exact terms; semantic search adds another route to candidates; reranking selects among the fused results. Reuse these components rather than maintain a bespoke retrieval stack. Jev adds an external service dependency and sends candidate metadata outside the host. |
| **One dataset per indexed document** | The retrieval decision is which dataset to inspect, not which arbitrary text fragment to quote. Indexing names/descriptions keeps discovery small; actual schema and rows are inspected only after selection. Sparse descriptions remain a constraint. |
| **Disk-backed DuckDB before pandas** | Aggregations should use source rows rather than a preview, without materialising large tables in Python memory. Bounded results then support flexible Python transformations and charts. This keeps the prototype within a small container footprint. |
| **API model for the agent** | The development configuration uses `gpt-6.1-sol`; `CUSTOM_MODEL` selects the deployed model. The requirement is reliable multi-step tool use and SQL generation without a local GPU. Public-data scope makes an API deployment feasible, but prompts and tool outputs still leave the host. This is an operational choice, not a demonstrated claim of superiority over other models. |
| **`text-embedding-3-small`, 1,536 dimensions** | A compact persisted representation for a few thousand short metadata documents. The selection limits index size and incremental embedding work; this submission does not establish that it is the optimal embedding model. Changing it requires re-embedding. |

The agent supplies four typed searches itself, so qmd's configured generation model (`gpt-6-luna`) is not a separate query-expansion step in the normal application path. No custom model is trained or fine-tuned. Model choice remains provisional until effectiveness, latency and cost evidence supports keeping it or choosing a smaller alternative.

## Data provenance, processing and responsible use

**Sources.** The corpus comes from active entries returned by the data.gov.sg dataset-list API, retaining each dataset's ID, publishing agency, name and description. The recorded development snapshot contained 4,664 datasets; a fresh build may contain a different number. Numerical analysis loads selected agency-published datasets from data.gov.sg, including housing, population, transport and weather series. The [API overview](https://guide.data.gov.sg/developer-guide/api-overview) describes dataset access; no private agency data or synthetic observations are used to supply application answers.

**Processing.** The indexer creates one Markdown file per dataset, with the ID as filename, agency/format frontmatter, and a name/description body. It tracks source update timestamps for incremental corpus refresh and removes vanished entries. qmd builds lexical and vector indexes; it does not embed every source row. The analysis service bulk-downloads datasets, with offset pagination as a CSV fallback, and converts them to versioned Parquet caches. CSV source fields are retained as strings and the internal `vault_id` is omitted; analyses explicitly cast values. GeoJSON properties become string columns with geometry retained as JSON text. XLSX conversion supports one sheet, skips blank rows, includes hidden/filtered rows, and rejects formulas, error cells and ambiguous headers. These choices preserve inspectable source values but do not preserve spreadsheet display formatting.

**Coverage and representativeness.** This is a catalogue of published public datasets, not all government information. Publication lags, sparse descriptions, revised definitions and uneven geographic coverage constrain answers. Housing-heavy benchmark questions do not establish equal effectiveness across all agencies. A census count is a dated observation, not a real-time population estimate; an association between area-level measures is not evidence about individual residents. Unsupported formats and absent fields must lead to a limitation rather than invented precision.

**Licence and attribution.** Contains information from datasets published on [data.gov.sg](https://data.gov.sg/), made available under the [Singapore Open Data Licence v1.0](https://data.gov.sg/open-data-licence) (licence reviewed 29 October 2026). The licence permits commercial and non-commercial reuse subject to its conditions, including conspicuous source acknowledgement and a link to the current licence. Dataset IDs, names and source links accompany substantive answers; record access dates and retain dataset-specific caveats when exporting an analysis. The licence excludes personal data and certain third-party rights and does not imply agency endorsement. This data notice does not relicense the upstream software or grant rights to official branding.

**API access and robots.** The application obtains metadata and rows through APIs and published download URLs, rather than crawling website HTML. On 29 October 2026, the website's [robots.txt](https://data.gov.sg/robots.txt) allowed `/` for all user agents; that observation is not permission to ignore API terms or future changes. Clients identify themselves with a User-Agent, retry transient failures and honour rate-limit retry delays where supplied. Use an API key for sustained workloads; do not bypass access restrictions.

**Privacy and external processing.** Public source data is not a reason to enter confidential information. The answer-model endpoint receives questions, profile role/preferences, conversation context and tool outputs, including schema samples and query results. qmd sends corpus text and search text to the configured embedding endpoint; Jev receives search/candidate metadata for reranking. This prototype has no configured guarantee of provider retention, residency or zero training use. Do not enter personal, classified or otherwise sensitive material without an approved provider and data-handling arrangement.

**Storage.** `data/app/` holds per-user profiles/chat history; Hermes state volumes retain execution history, and CLI transcripts export to `data/runs/cli/`. Corpus, cached datasets and charts also persist under `data/`. These generated files are gitignored, but there is no automatic retention/deletion schedule or production encryption-at-rest policy implemented here. Operators must manage retention, access and deletion; app and gateway state must be preserved together for turn recovery. Development transcripts in `agent_logs/` are a separate submission artifact.

## Evaluation methodology

The completed experiment achieved **39/50 on initial API grading and 45/50 after AI adjudication**. The [methodology](evals/methodology.md), [benchmark report](evals/benchmark-report.md) and [sanitised per-case evidence](evals/evidence/tap-eval-001/README.md) describe the procedure, results and limitations. The evidence bundle includes all answer pairs, exact grader inputs, original judgments and eleven AI review records, with an offline score verifier.

The curated 50-question set spans discovery, schema/coverage, numerical analysis, joins, trends, charts, ambiguity and unsupported requests. This matches the product's central challenge: choosing the right evidence and performing a defensible calculation, rather than merely producing fluent text. Each independent question used a fresh Hermes session and frozen profile/date context. Effective questions and grader-only case notes are preserved separately; q022’s freshness cutoff was not shown to Hermes. Independent reference answers, generated using the Claude Code harness with Claude Opus 5.5 at high effort and full internet access, are compared with Hermes answers by an API LLM grader across all 50 cases. The rubric prioritises dataset suitability, periods, units, denominators, arithmetic and supported interpretation; equivalent defensible answers can pass.

LLM-as-judge was chosen because these open-ended questions can have multiple valid datasets, calculations and explanations; exact string matching would reject equivalent defensible answers. A shared rubric makes assessment consistent across cases, while evidence-based AI adjudication checks uncertain judgments and suspected reference errors against official sources. This review reduces specific grading errors but is not independent human validation.

Reference answers are model-generated evidence, not infallible truth: suspected reference errors require review. Missing, failed and unresolved cases remain in the denominator. The protocol records the amendment from a planned human/AI split to all-AI grading. Text grading does not assess chart images, and differences in reference-agent tools/sources must be disclosed. This is a small, curated workflow benchmark, not a controlled model comparison or a population-wide reliability estimate. These limits make the methodology interpretable without claiming results prematurely.

## Setup

```bash
cp .env.example .env     # then fill in the four values
```

`.env` needs four values: `CUSTOM_URL`, `CUSTOM_MODEL`, and the two keys to request,
`CUSTOM_KEY` (model endpoint) and `TYPESAFE_API_KEY` (the Jev reranker). Email
**jerryyangshaoern@gmail.com** for those. Everything else has a default in `docker-compose.yml`.

Log in at `http://127.0.0.1:3000` with any username and the password **`datagov-demo-2026`**.

> **Before any Cloudflare/ngrok tunnel**, set your own `APP_PASSWORD`, `SESSION_SECRET` and
> `API_SERVER_KEY` in `.env`, then recreate the web and gateway services. Generate secrets with
> `openssl rand -hex 32`. The checked-in defaults are for local development; the known session
> secret would let someone forge cookies. Shared-password access remains suitable only for trusted testers.

| Variable | Notes |
|---|---|
| `TYPESAFE_API_KEY` | For qmd's Jev reranker. Required — **request this**. |
| `CUSTOM_URL` | The **OpenAI chat-completions base**: `https://api.openai.com/v1`. The client appends `/chat/completions` itself. |
| `CUSTOM_KEY` | Key for that endpoint. **Request this.** |
| `CUSTOM_MODEL` | Model id served by `CUSTOM_URL`. |
| `DATAGOV_API_KEY` | Optional. Higher rate limits. |


**`CUSTOM_URL` feeds both Hermes and qmd.** The endpoint must serve the answer model selected by `CUSTOM_MODEL` and `text-embedding-3-small` for corpus/query embeddings. `models.provider.generate` in [`services/qmd/index.yml`](services/qmd/index.yml) selects a generation model only if qmd's own remote query expansion is invoked. The normal agent path supplies typed searches and bypasses that step. If changing provider, check model availability and embedding compatibility rather than changing the answer model alone.

## Run

Everything runs in Docker. The sequence below assumes macOS with Homebrew and Git installed, and GitHub access to this private repository. On Linux or Windows, install Docker Engine with Compose v2 or Docker Desktop, then follow the repository, credentials and startup steps using your platform's terminal.

1. Install and prepare the macOS container runtime:

```bash
brew install colima docker docker-compose
```

Homebrew's Compose plugin must be discoverable by the Docker CLI. Add `"cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"]` to `~/.docker/config.json`, preserving any existing settings. On Intel Macs, use `/usr/local/lib/docker/cli-plugins` instead; `brew --prefix` identifies your Homebrew prefix. Create the file and its parent directory if they do not exist. A minimal configuration on Apple Silicon is:

```json
{
  "cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"]
}
```

```bash
colima start --cpu 4 --memory 8 --disk 60
docker compose version
```

2. Clone the repository and configure credentials:

```bash
git clone https://github.com/mcxraider/tap-submission.git
cd tap-submission
cp .env.example .env     # fill in the four values described in Setup
```

3. Validate the configuration, then build and start the stack. First boot takes approximately 15 minutes:

```bash
docker compose config --quiet
docker compose up --build -d --wait --wait-timeout 1800
```

4. Open `http://127.0.0.1:3000` and log in with the credentials described in Setup:

```bash
open http://127.0.0.1:3000
```

To inspect startup progress from another terminal in the repository directory, run `docker compose logs -f qmd`. Press Ctrl-C to stop following logs; the containers keep running.

Compose brings up the indexer, qmd, the dataset service, the Hermes gateway and the web app in
dependency order and waits for each to be healthy. `--wait-timeout 1800` is the first-boot
budget; without it compose gives up before qmd is ready.

**First boot takes ~15 minutes**, almost all of it qmd: it downloads a tokenizer and embeds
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

Development setup: Apple Silicon with Colima at 4 CPUs / 8 GiB. The image total is approximate; first-boot timing depends on the network and provider limits.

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

Rebuilding application containers leaves a separately running tunnel process in place, although requests can fail during service restart. Demo availability still depends on the host and tunnel.

Operating the stack — readiness, logs, corpus refresh, state to preserve, recovering an
unresolved turn — is in [`docs/runbook.md`](docs/runbook.md).

The qmd image fetches `https://github.com/mcxraider/qmd-TAP.git` during the Docker build,
including its remote-provider and TypeSafe support. No sibling checkout is needed.
`QMD_REPO_REF` selects the revision and defaults to `main`; pin a SHA in `.env` to freeze it. `models.provider.generate` in
`services/qmd/index.yml` selects the optional remote query-expansion model. Compose maps `CUSTOM_KEY` to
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

Embedding is incremental by content hash, so a corpus refresh re-embeds only what changed; an unchanged corpus does not need new embeddings. The corpus is embedded with `text-embedding-3-small` at 1,536 dimensions. On
26 October 2026, all 4,664 documents produced 4,633 chunks in 4m 22s, with none
pending in that recorded development run. qmd can deduplicate identical document content; file count and indexed chunk count need not match.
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
of the [deployment plan](docs/frontend-hermes-deployment-plan.md) is what has to happen before widening access.

Only qmd and Hermes receive model credentials; the dataset service receives only its optional
data.gov.sg key, and no secret reaches a `NEXT_PUBLIC_` variable. Because it execs model-written
pandas, the dataset service is the one that runs non-root with `cap_drop: ALL`,
`no-new-privileges`, and memory/pid limits.

`gateway.api_server.max_concurrent_runs: 2` caps the gateway at two analyses at a time.
A third simultaneous question gets a clear "the agent is busy" rather than queueing.
Concurrent DuckDB queries share a 2 GiB container, with a 1.5 GiB budget per connection,
so two large queries can exceed available memory. The cap does not cover a CLI run sharing
the same dataset service — run one or the other.

### API quirks and reproducibility

The dataset client sends a User-Agent because bare clients encountered HTTP 403. CSV fallback pagination uses explicit offsets: the returned `links.next` cursor was observed repeating the first page. Page requests respect the 10,000-row upstream limit; that is a page-size cap, not a cap on the population used for aggregation. Downloads publish Parquet atomically after successful conversion. These behaviours are implemented in `services/datagov-mcp/datagov.py` and `server.py`.

For a repeatable handoff, record this repository's commit and pin `QMD_REPO_REF` and `HERMES_REPO_REF` to the tested upstream commit SHAs in `.env` before building. Defaults follow `main`, so a later build can otherwise fetch different code. Live upstream datasets and API model behaviour can also change; retain source access times, cache timestamps and input hashes when reproducing a particular answer. A source revision pin alone does not freeze those dependencies.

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
The checked-in qmd configuration and Hermes config/SOUL are copied from their images at startup; rebuild the relevant image after changing those source files.

## Verification

After startup, log in, ask a dataset-discovery question, then request a numerical answer and a chart using the examples above. Check that sources open and that refreshing the chat restores the same turn. The full readiness check makes real MCP/model calls and can incur inference usage:

```bash
docker compose exec hermes-api /app/preflight.sh
```

For engineering checks from the repository root:

```bash
docker compose run --rm datagov-mcp python -m pytest test_server.py -v
docker compose run --rm indexer python test_corpus.py
(cd web && npm ci && npm test)
sh services/hermes/test/test_preflight.sh
```

The dataset/indexer suites include live production API checks; they require network access. Use `-m "not live"` on the dataset pytest command to skip its live cases. The web tests require a Node.js version with native TypeScript stripping (Node 22.18+). Synthetic fixtures used for engineering fault tests are separate from the public datasets used to answer questions; passing those checks is not a benchmark correctness score. See `evals/README.md` for evaluation setup and execution.

## Limitations and next improvements

- **Discovery is metadata-only.** Names/descriptions can be missing or misleading; retrieval does not search all row values or schema fields. Catalogue-wide counts and usage/access questions are constrained by the exposed tools. A negative search is not proof that an agency holds no such data.
- **Format and analytical boundaries.** CSV, GeoJSON attributes and supported single-sheet XLSX can be analysed. API and PDF entries are discoverable but cannot be loaded. Spatial joins, map rendering and a validated forecasting pipeline are not implemented. Geographic identifiers and definition changes need explicit review before joining series.
- **Cache freshness.** Current ingestion uses temporary files and atomic publication to avoid publishing failed downloads, but existing Parquet files are reused without source-revision revalidation. `cachedAt` reports the local copy's time; it is not proof of currentness or validation of an arbitrary pre-existing file. Source-version validation and explicit refresh/provenance controls are priorities.
- **Generated calculations still need review.** Tool execution grounds numbers but does not prove the model chose the correct denominator, join or interpretation. Source links and inspectable code support review; they do not certify policy conclusions. Prompt rules are not a formal safety guarantee.
- **Trusted-demo security.** Cookies are HMAC-signed, but one shared password and user-chosen usernames are not individual identity assurance. Chart ownership is not enforced. Model-written Python executes inside the dataset container; its restrictions reduce exposure but do not make it a hardened multi-tenant sandbox. Do not widen access without the authentication, artifact isolation and execution hardening described in the deployment plan.
- **Capacity and recovery.** One web process owns the process-local user-file lock. Two admitted API analyses can compete for the dataset container's 2 GiB; CLI activity is outside that cap. Recovery is bounded by gateway retention, and unknown outcomes block rather than silently retry as new work. There is no production queue or unlimited-outage recovery.

With more time/resources, prioritise cache revision validation and per-analysis provenance, then individual authentication and chart ownership, resource-aware admission and stronger execution isolation. Broader format support and model/retrieval alternatives should follow demonstrated user need and benchmark evidence.

## Deployment considerations

The intended deployment is a trusted pilot for policy officers and analysts working with public data, with the agent added to the existing catalogue workflow. It produces research inputs for human review; confidential casework is outside scope. The current local footprint is four CPU cores and an 8 GiB Docker VM, with a 2 GiB dataset container and a 1.5 GiB DuckDB budget per connection. Two concurrent API analyses are admitted; this is a configuration limit, not a measured throughput guarantee. At larger scale, plan capacity around simultaneous analyses, query memory, growing Parquet caches and provider quotas, then load-test before adding workers. As an illustrative planning scenario, ten isolated analysis workers at the current 2 GiB container limit would allocate 20 GiB before retrieval, web and gateway overhead; that architecture is not implemented.

Inference expenditure consists of answer-model tokens, query embeddings, reranking and incremental corpus embeddings. No validated per-answer cost is reported yet. Monitor cost per completed answer alongside p50/p95 completion latency, admission rejections, tool failures, unresolved turns, cache age, memory pressure and sampled numerical/source correctness. Success rates alone can hide confidently wrong answers.

A specific deployment risk is a convincing answer computed from stale cached data. Current cache reuse does not revalidate the source revision. A wider rollout should expose snapshot provenance, validate revisions before reuse, and require source review for consequential decisions. These production controls are proposed, not implemented.

## Resource access

Local compute uses Docker/Colima and does not require a GPU. Public data.gov.sg APIs can be tested without a key; production workflows should use one for higher limits. The application additionally requires access to a compatible answer/embedding endpoint and TypeSafe Jev. Contact the author for the demonstration credentials described in Setup; keep them in `.env` and never commit them. The default configuration is **not guaranteed to run entirely on free-tier allowances**. Available credits, model access and reranker quotas must be confirmed for the review period; sustained production use may incur provider and hosting charges. A hosted demo is convenient access, not a replacement for local execution instructions.

## Development process and iterations

Development proceeded from dataset discovery and a small analysis toolset to a browser-integrated agent, then focused on the failures exposed by real execution. The [development logs](agent_logs/) preserve prompts, tool calls and decisions; the account below summarises the resulting choices.

1. **Start with the catalogue, not hand-selected datasets.** The indexer and qmd made the public catalogue searchable without maintaining a parallel retrieval implementation. One dataset per document kept the retrieval unit aligned with the decision the agent needed to make. The small metadata corpus made full-catalogue discovery practical while leaving row downloads on demand.
2. **Move beyond the initial lexical-only bring-up.** BM25 was useful for establishing the pipeline, but the intended workflow also needed semantic matching. The startup sequence became update → embed → verify pending count → serve, because a listening search service or a successful embed exit code did not establish that vectors were available. Query expansion moved into the agent's four typed searches rather than adding another rewriting step.
3. **Replace the pandas-first bottleneck with SQL-first analysis.** Larger HDB questions exposed the cost of full-dataframe materialisation and brittle loading. Downloads/conversion became the dataset service's responsibility, with atomic publication and disk-backed DuckDB aggregation. Python remained available for small transformations and charts instead of becoming the default way to scan every source row.
4. **Integrate execution into the existing browsing workflow.** The local website reproduction retained dataset navigation and added chat, profiles, sources and charts. The browser integration uses the native Runs API through a server-side adapter. Persisting a turn before dispatch and reconciling after refresh addressed the ambiguity of a lost response without asking the analysis twice.
5. **Narrow the agent's authority and improve presentation.** General shell/web/file tools were disabled in favour of the two MCP services. Browser-specific rendering rules and role-sensitive code display made the same underlying analysis usable by policy officers and data scientists. Format support expanded to GeoJSON attributes and constrained XLSX rather than claiming arbitrary-file analysis.

These iterations favour existing retrieval/orchestration components and a small application-specific data layer. They also leave explicit tradeoffs: external providers, snapshot freshness, bounded recovery and a trusted-user security model. Historical engineering reports under `docs/` describe the revisions tested at the time and can contain findings superseded by later changes; the current behaviour and limitations are stated here.

## Use of coding agents

Claude Code and Codex supported repository exploration, implementation, debugging, test construction/execution, review and documentation. Tasks included Docker/runtime integration, SQL-first data access, format converters, the browser Runs adapter and recovery flow, and the evaluation pipeline. The author supplied the product direction and constraints, steered iterations, and selected the final approach; coding-agent output was checked through source inspection, targeted tests and live workflow checks rather than accepted solely because it looked plausible.

Exported coding-agent conversations, including prompts and tool activity, are in [`agent_logs/`](agent_logs/). These development logs are distinct from application-agent execution transcripts in generated `data/runs/cli/` and evaluation run artifacts. The exports retain user/assistant messages and tool activity, with system attachments, private reasoning and bookkeeping omitted. Codex exports were refreshed through submission preparation; the active conversation stops before its final commit/push result. Configured credentials and recognised API-token patterns were replaced with explicit redaction markers, as described in `agent_logs/README.md`. Original local session files were not modified. The logs document the process; they do not establish that every proposed change was implemented.
