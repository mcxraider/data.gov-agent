# Frontend–Hermes staged implementation plan

Updated on 26 October 2026 against this working tree and the sibling Hermes checkout at
`81f598775154c3e3c5e79eb8c427d36db8e746f6`. This is an implementation plan, not a claim that
integration or acceptance testing has been completed. The current Docker build installs a remote
branch tip; Stage 0 must establish which revision actually runs.

## Target and implementation sequence

Deliver a local application where an officer starts Compose, opens the existing frontend, finds
datasets, runs an analysis, sees its SQL/code/chart, and continues the conversation. Refreshing or
closing the browser must leave admitted work running. Reopening the chat must recover its state
without silently executing the question again.

Keep Next.js as the authenticated backend for the browser and Hermes as the execution engine.
Use the native **Runs API**, with explicit API-owned sessions. Next owns application users, chat
ownership, turn correlation, and display history. Hermes owns the complete execution transcript,
including tool results. Use one web process and one persistent Hermes gateway initially.

```mermaid
flowchart LR
    B[Browser chat] -->|Same-origin requests| W[Next.js backend]
    W -->|Create / status / events / stop| H[Hermes gateway]
    H --> Q[qmd MCP]
    H --> D[datagov MCP]
    W --> A[(App ownership and display records)]
    H --> S[(Hermes sessions and run ledger)]
    D --> C[(Charts and dataset cache)]
    W -->|Read-only chart access| C
```

The transport decision is already made: native Runs separates execution from observation and
provides keyed admission, status, bounded event replay, and Stop. Full browser-history replay
through Chat Completions loses tool context; explicit-session Chat Completions ties execution to
the request stream. Gateway WebSocket attachment is unnecessary for new API-owned chats. See
[the transport reassessment](hermes-transport-reassessment.md) for the comparison and evidence.

| Stage | Accomplished at the end | Dependency |
|---|---|---|
| 0. Verify the backend contract | A reproducible Hermes image and captured Runs behavior | Existing backend prerequisites |
| 1. Establish app ownership and storage | Server-owned chats/turns with safe local persistence | Stage 0 contract |
| 2. Admit and reconcile runs | Authenticated execution, duplicate protection, durable display results | Stages 0–1 |
| 3. Observe run progress | Tested SSE translation and a documented app event contract | Stage 2 |
| 4. Connect the chat UI | Real submission, progress, final answers, and explicit Stop | Stages 2–3 |
| 5. Complete recovery behavior | Refresh, lost-response, replay-gap, and restart handling | Stages 1–4 |
| 6. Verify tools, resources, and artifacts | Bounded execution and correct charts, citations, and analysis evidence | Live path from Stages 2–5 |
| 7. Automate startup | One Compose command prepares retrieval and starts a usable app | Stages 0–6 |
| 8. Accept and document the local release | Recorded end-to-end evidence and an operator runbook | Stages 0–7 |
| 9. Prepare shared access, when required | Real authentication and user/execution/artifact isolation | Separate release scope after Stage 8 |

Implement in this order. Add focused tests with the stage that introduces the behavior. Temporary
manual gateway startup is acceptable during development; Stage 7 removes it from the user flow.
Stage 8 is the local release milestone. Stage 9 is required before widening access.

## Current baseline

- `web/app/api/chat/route.ts` returns a fixed mock NDJSON answer and a mock chart. Its comments
  describe Chat Completions events, which must be replaced for native Runs.
- `web/app/chat/ChatApp.tsx` generates chat IDs, posts the complete display history, appends text,
  and saves the whole chat from the browser when the stream ends. It has no run reconnection or
  Stop flow. Its exception handler replaces any partial answer with an error string.
- `web/app/users.ts` stores profile and chats in one JSON file per user. `saveUser` writes directly;
  profile and chat read–modify–write operations can lose each other's updates.
- `/api/chats` accepts client-authored whole-chat replacements. Middleware checks cookie presence;
  `currentUser()` checks for a valid existing user file. Login uses a shared password and an
  unsigned username cookie, so this is only a trusted local prototype.
- Compose has a CLI-profile Hermes service, no `hermes-api`, and no gateway configuration for web.
  qmd startup performs `update` but leaves embedding as a manual command. Web publishes port 3000
  on all host interfaces; qmd and datagov publish localhost ports.
- Dataset analysis already supports CSV, GeoJSON, single-sheet XLSX, disk-backed SQL, pandas, and
  charts. Preserve this tool interface and the dataset browser's direct data.gov.sg behavior.

Do not add a queue service, database server, generic provider framework, or retrieval implementation
for the local integration. Retrieval remains qmd + Jev; agent behavior remains in `SOUL.md`;
HTTP to data.gov.sg remains in `datagov.py`.

## Stage 0 — Pin Hermes and prove the Runs contract

**Outcome:** implementation targets an observed, reproducible backend rather than assumptions
from a sibling checkout or the mock route's comments.

**Work**

1. Update `services/hermes/Dockerfile` and its Compose build arguments so the installed fork is
   checked out at an explicit revision. Record both the requested revision and the installed
   `/opt/hermes` revision. The installer currently follows the fork's branch tip; a build argument
   alone is insufficient unless the install/checkout actually uses it.
2. Start a temporary internal API gateway with the existing provider settings, config, SOUL, CA
   bundle, and healthy MCP services. Use a separate API state volume from CLI. Generate a gateway
   secret, pass it only to server processes, and keep it distinct from the model gateway key.
3. Inspect authenticated `/v1/capabilities` and `/health/detailed`. Require the create/status/events/
   stop surface and persistent Runs idempotency. A health HTTP 200 can still describe degraded
   readiness; inspect its JSON. Treat memory-only idempotency fallback as a failed prerequisite
   for the intended recovery guarantees.
4. Run a small real question through `POST /v1/runs` with explicit `session_id` and an
   `Idempotency-Key`. Capture admission, event frames, status, terminal output, and the actual
   provider/model. Omit model overrides so config selects the provider.
5. Repeat admission with the same key/payload, then with changed input. Verify original-run replay
   and conflict behavior. Submit a follow-up in the same API session and confirm tool transcript
   context is available. Detach an observer and confirm execution continues; exercise Stop too.
6. Record actual event names, fields, call IDs if available, control payloads, TTLs, concurrency
   rejection behavior, and terminal/status differences. Use these observations for adapter fixtures.

**Primary files:** `services/hermes/Dockerfile`, `docker-compose.yml`, and a sanitized evidence
folder under `docs/` using the existing live-evaluation convention.

**Exit gate:** the pinned image passes an authenticated native run and same-session continuation;
duplicate admission returns the original run; persistent state survives a gateway restart. Evidence
identifies the image/source revision and contains no credentials. If capabilities differ from the
inspected source, update the following stages before implementing against them.

## Stage 1 — Make chats and turns server-owned

**Outcome:** the app can safely identify who owns a conversation and persist a turn before any
external execution starts. Concurrent profile/chat writes no longer overwrite each other.

**Work**

1. Extend the store in `web/app/users.ts` with a schema version and server-owned chat/turn records.
   Retain the existing per-user JSON files for this single-process deployment.
2. Introduce one serialized per-user read–modify–write operation that reads the latest file inside
   the critical section and atomically replaces it using a temporary file in the same directory.
   Migrate every writer, including login initialization, `saveProfile`, and the chat route. Merely
   putting a mutex around `saveUser` after callers read stale objects does not prevent lost updates.
   Do not hold this critical section over Hermes or model requests.
3. Create app chats on the server and assign an opaque, unique Hermes API session ID. Resolve
   ownership through the authenticated user's stored chat; never trust a client-selected session,
   backend run ID, provider, URL, instructions, or model.
4. Replace unrestricted whole-chat PUTs for live chats with narrow operations, such as creation
   and title editing. Browser messages cannot overwrite execution state or server-owned output.
5. Preserve existing records as legacy display-only chats. Show them normally, but require an
   explicit new-chat/fork action to start execution; an old display transcript has no recoverable
   Hermes tool history. Do not silently convert it into a continued execution session.
6. Define bounded message/request sizes and validate all IDs. Apply `currentUser()` plus chat
   ownership to every forthcoming operation; cookie presence alone is insufficient.

Use this minimum logical data model; exact TypeScript names can follow the existing conventions:

| Record | Required fields / purpose |
|---|---|
| Chat | Server ID, owner (explicit or enforced by user-file membership), title, timestamps, legacy/live marker, private Hermes session ID, display messages, current/recent turns |
| Turn | App request ID, chat association, server idempotency key, exact normalized dispatch payload, timestamps, admission state, Hermes run ID when known, observed execution state |
| Result | Final display Markdown, terminal status, available partial/error/completion details, request/run correlation used for idempotent reconciliation |

Keep admission states separate from observed Hermes status. At minimum distinguish prepared,
admitting/uncertain, admitted, and definitively rejected. An HTTP timeout is an uncertain admission,
not proof of failure. Track `stopping` as an app intent; `unknown` as unresolved execution.

**Primary files:** `web/app/users.ts`, `web/app/actions.ts`, `web/app/api/chats/route.ts`; small
store/type helpers only if they clarify the implementation.

**Verification and exit gate:** fixtures covering existing user files still load; legacy history is
preserved; interleaved profile and chat updates preserve both changes; interrupted replacement
leaves a valid old or new file; forged owner/session/run fields are rejected. All production writers
use the same mutation path. Process-local serialization is explicitly limited to one web process;
multiple replicas require transactional storage before deployment.

## Stage 2 — Add run admission, status, and server-side reconciliation

**Outcome:** an authorized app turn starts one identifiable Hermes run, and its final answer is
saved by the backend even if the browser does not complete its own save.

**Work**

1. Add a server-only Hermes adapter, for example `web/app/hermes.ts`, with create/status/observe/
   stop operations. Centralize bearer authentication, backend URL, timeouts, error normalization,
   and protocol handling. Routes own app authentication and authorization. No browser gets the
   shared gateway key or authority to select an arbitrary Hermes resource.
2. Build dispatch as `{input, session_id, instructions}`. Derive preferences from the current
   stored profile, subordinate to SOUL. Send only the new user input; omit `conversation_history`
   and `previous_response_id` so Hermes loads its complete transcript. Do not pass the example
   alias `model: "hermes-agent"` as an actual upstream model override.
3. Inside the serialized store mutation, validate the chat is available and persist the user
   message, unique request/key, and frozen dispatch payload. Reserve the turn before dispatch.
   Keep that normalized payload unchanged if preferences are edited during an admission retry.
4. Call Hermes outside the store critical section. Save its returned run ID before sending app
   acceptance. Concurrent retries of the same request must converge on the same stored turn;
   reusing an app request ID with different content must fail.
5. Handle lost admission responses by exact keyed retry within the verified retention window.
   Never create a new key because a response/save was lost. Treat definitive validation,
   ownership, conflict, and capacity errors separately from transport uncertainty. Return a clear
   capacity response for the gateway's 429; do not introduce a hidden application queue.
6. Block a different submission while the chat has an active or unresolved turn. Hermes session
   serialization is a safety net, not permission for accidental queued duplicate questions.
7. Implement one idempotent reconciliation operation shared by status reads and event completion.
   Persist final `output` and execution status together; upsert one assistant result per turn.
   Preserve useful failed/partial output and available detailed flags. Do not downgrade known
   failure details when a later status projection omits those fields.

Proposed same-origin routes:

| App route | Responsibility | Hermes call |
|---|---|---|
| `POST /api/chats` | Create an owned live chat | None; allocate session ID server-side |
| `GET /api/chats` | Return display history and app turn summaries | Reconcile selected active chat through the run route |
| `POST /api/chat` | Accept `{chatId, requestId, message}`; persist/admit or recover; return 202 and app turn identity | `POST /v1/runs` with stored key/payload |
| `GET /api/chats/<chatId>/run` | Recover uncertain admission where safe; read/reconcile current turn | `GET /v1/runs/<storedRunId>` once known |
| `GET /api/chats/<chatId>/events` | Observe the owned turn with validated cursor | Implement in Stage 3 |
| `POST /api/chats/<chatId>/stop` | Request Stop for the owned current turn | `POST /v1/runs/<storedRunId>/stop` |

Return only app-facing metadata needed by the UI. If a request carries a turn identifier, verify
it belongs to that chat so a stale tab cannot stop or observe a newer turn accidentally.

**Primary files:** adapter, `web/app/api/chat/route.ts`, chat creation/list route, new run/stop
routes, and store helpers from Stage 1. Replace obsolete Chat Completions wiring comments.

**Verification and exit gate:** a real turn can be admitted and polled without the UI; repeated
requests/lost-response recovery produce one run and one user/result pair; altered duplicate
payloads fail; ownership is enforced on every route; profile edits do not change retry payloads;
failed runs retain useful output. No model execution is initiated before the app turn is saved.

## Stage 3 — Translate native events into the app stream

**Outcome:** the backend supplies tested progress and authoritative result events, independent of
the mock stream's framing and assumptions.

**Work**

1. Implement the adapter's observation path and owned events route. Keep NDJSON between Next and
   the browser to minimize UI changes; parse native Hermes SSE inside the server-only adapter.
2. Parse complete SSE frames with a streaming UTF-8 decoder, retained partial buffers, CRLF
   handling, joined `data:` lines, comment/keepalive skipping, and bounded malformed-frame handling.
   Read the event name from the native JSON `event` field and preserve the SSE sequence ID.
3. Include app chat/turn identity and sequence where available in normalized events. Deduplicate
   by run/turn and sequence. Track tools by call ID if supplied; test a documented fallback when
   the installed backend supplies only tool names, including concurrent calls with the same name.
4. Add an explicit terminal snapshot carrying authoritative Markdown and state. On completion,
   reconcile/save on the server before presenting the committed snapshot. Stream EOF alone does
   not establish success. On storage failure, show a recoverable save/reconciliation error.
5. Release the upstream observer when the browser disconnects without stopping the run. Use
   no-cache streaming responses and make Next/proxy timeout behavior explicit. Do not impose an
   ordinary short request deadline on a healthy observation stream.

| Backend signal | App contract and rendering rule |
|---|---|
| Admission / execution status | Thinking, admitted/running, or waiting state only when actually observed |
| `message.delta` | Append provisional Markdown |
| `message.interim` | Optional progress; do not repeat text with `already_streamed: true` |
| `tool.started` / `tool.completed` | Tool identity/name plus start/finish/error where available |
| Terminal event or reconciled status | Snapshot replaces provisional Markdown; retain actual status and useful output |
| `approval.request` / clarification | Explicit unsupported-control event; invoke the Stage 6 policy |
| `replay.truncated` / expired event stream | Recovering event followed by status reconciliation, never a new execution |
| Malformed stream / transport loss | Observation error distinct from execution failure; reconcile status |

Do not expose raw reasoning or unrestricted tool argument/result previews. Native Runs does not
currently have full Chat Completions `hermes.status` parity for provider retries and compaction;
use honest generic thinking/tool progress. A terminal event and polling can expose different
partial/completion fields, so normalize only fields actually present.

**Primary files:** Hermes adapter, new events route, shared app event types; revise the contract
comment in `web/app/api/chat/route.ts`.

**Verification and exit gate:** fixtures cover split UTF-8 characters, split frames, CRLF,
comments, multiline data, malformed/unknown events, duplicate IDs, same-name parallel tools,
failed output, and authoritative final replacement. A real observer can detach and reattach while
the original run continues. Terminal reconciliation creates no duplicate assistant message.

## Stage 4 — Replace the mock chat flow with the live lifecycle

**Outcome:** an officer can ask a real question, watch progress, read the final answer, continue
in the same session, and explicitly request Stop.

**Work**

1. Update `ChatApp.tsx` to create a server-owned chat, generate one request ID per intended user
   turn, submit only the new message, then observe the returned app turn. Preserve the landing
   page's `?q=` flow and chat URL navigation without duplicate submissions under React effects.
2. Load server display records and run summaries instead of blindly merging local whole-chat
   replacements. Remove the final browser PUT as the execution-history commit. Optimistic text
   is allowed, but server acceptance/reconciliation establishes durable state.
3. Track state per chat/turn rather than one global `busy` flag. Disable submission for that
   chat while active/unresolved; render backend capacity rejection clearly for another chat.
   Ignore late events from a previously selected turn when updating the visible turn.
4. Render provisional text separately from lifecycle/error information. A terminal snapshot
   replaces it; failure/partial/interrupted banners remain visible after refresh. Transport errors
   must preserve already rendered text while the app checks status.
5. Add Stop through the owned route; show `stopping` until a terminal status is confirmed.
   Navigating between chats or closing the page only detaches observation. Explain that blocking
   MCP work may continue briefly after Hermes receives Stop.
6. Keep the current Markdown tables, fenced SQL/Python, dataset chips, and charts. Add the
   missing `run_sql` label in `toolLabel.ts` and its existing test. Provide an explicit action from
   legacy display-only history to a fresh live chat.
7. Remove the mock reply and `/api/chat?mock-chart` handler from the production route once the
   live flow is connected. Clearly show backend unavailability; do not fall back to fabricated data.

**Primary files:** `web/app/chat/ChatApp.tsx`, `toolLabel.ts`, `toolLabel.test.ts`, any small shared
lifecycle types, and the mock route cleanup. Reuse `Markdown.tsx` except for targeted fixes.

**Verification and exit gate:** from the browser, a dataset-discovery question and a short analysis
use real Hermes; progress and SQL render; a same-chat follow-up retains context; Stop sends an
explicit control request. Double-click/Enter duplication and `?q=` initialization create one turn.
The mock reply and sample-chart endpoint are no longer part of the live execution path.

## Stage 5 — Finish reconnect, uncertainty, and restart recovery

**Outcome:** losing a browser connection does not lose ownership of the analysis or trigger a
replacement execution. Uncertain outcomes remain visible and block unsafe continuation.

**Work**

1. On reopening an active chat, load its stored turn and reconcile status before enabling send.
   If admission was uncertain, recover using its saved key/payload only while the verified ledger
   retention allows it. Do not blindly redispatch an unresolved turn after that window expires.
2. Reconnect events using sequence cursors only with the corresponding restored provisional text.
   A cursor alone can skip the beginning of the answer after reload. Either rebuild from complete
   available replay or show recovering until an authoritative snapshot is available.
3. On replay gaps/expired buffers, stop appending uncertain deltas and poll status with bounded
   backoff. Status and terminal output can recover the answer without replay. Do not treat missing
   event transport as failed execution, and do not repeat the original question.
4. Restart web while a run is active. On the next read, reconcile the same saved run, including a
   run that completed while web was down. No always-on web worker is needed for this local scope.
5. Restart Hermes gracefully and abruptly. Preserve observed `interrupted` outcomes. Treat canonical
   `unknown` and missing/expired status as unresolved, not completed or safe to retry.
6. Provide a visible unresolved-state explanation and a status recheck action. For a backend that
   advertises unknown resolution, an explicit acknowledgement may be added through an owned route:
   fetch current `admission_id` and `execution_generation`, validate the stored run association,
   and submit the exact control. Never resolve automatically or automatically resubmit afterward.
   Otherwise document an operator reconciliation procedure and keep the chat blocked.
7. Keep reconciled terminal answers in app storage for long-term display. Document what happens if
   an outage outlasts backend retention: manual reconciliation is required unless a separately
   tested session-history/final-output collection path is implemented.

Limits observed in the inspected source; confirm them against Stage 0's image:

| Mechanism | Limit and implementation consequence |
|---|---|
| Event replay | At most 1,000 in-memory entries per run; slow subscribers may disconnect |
| Orphan event transport | Sweep after 300 seconds from creation when unsubscribed; not five minutes from latest detach |
| Gateway restart | Event buffers disappear; recover through status/ledger, not a stored cursor alone |
| In-memory terminal status | One hour |
| Keyed durable admission/status | Separate 24-hour retention after last status update; persistence must be verified |
| Cross-store commit | App JSON and Hermes SQLite cannot commit together; stored key/payload bridges the uncertain window |

**Primary files:** adapter, store/reconciliation helpers, run/events routes, `ChatApp.tsx`, and
focused fault-injection fixtures.

**Verification and exit gate:** refresh during a slow tool, web restart, lost admission response,
repeated terminal delivery, replay truncation, event expiry, and gateway restart all preserve turn
identity and avoid automatic duplicate execution. Unknown/expired outcomes block new turns.
Document bounded recovery; do not claim exactly-once execution across arbitrary crashes/outages.

## Stage 6 — Verify tool policy, execution limits, and answer artifacts

**Outcome:** the live application uses the intended tool surface, stays within the local resource
budget, and delivers inspectable answers with working source links and charts.

**Work**

1. In `services/hermes/config.yaml`, set `gateway.api_server.max_concurrent_runs: 1` initially
   (source default: 10). Confirm simultaneous admissions enforce that cap. It does not cover a
   separate CLI analysis sharing datagov-mcp; document that operational restriction.
2. Remove unused Hermes `code_execution` from the API surface through declared config, verifying
   the actual installed surface. It is separate from datagov `run_pandas`. Decide explicitly
   whether general web tools are needed; preserve the existing sandbox ceiling and account for
   CLI impact if exclusions are global. Keep qmd eager and datagov tools discoverable.
3. Handle unexpected approval/clarification from both events and status: show the unsupported
   control clearly and explicitly request Stop. Do not silently wait, discard it, or enable broad
   auto-approval. Interactive controls are later scope unless a real acceptance scenario needs them;
   if added, enforce ownership and current request/prompt IDs and execution generation.
4. Test same-run concurrent pandas/chart calls. `redirect_stdout` and matplotlib state are
   process-global; one active run does not guarantee one tool call at a time. Serialize the affected
   MCP execution critical section or isolate per-call execution as needed, including the full chart
   close/execute/save/cleanup sequence. Verify two charts and two pandas outputs cannot mix.
5. Test resource limits: each DuckDB connection permits 1.5 GiB within a 2 GiB datagov container.
   Keep disk-backed SQL as the normal analysis path and bounded results before pandas/charting.
   Preserve non-root execution, dropped capabilities, pid/memory limits, and credential separation.
6. Reconcile `SOUL.md` chart instructions with the browser. `make_chart` currently returns
   `/data/charts/<12-hex>.png`, not just the basename. Require the browser image form
   `![Chart title](/api/charts/<12-hex>.png)` and retain the basename/host location for CLI use.
   Include internal `/datasets/<d_id>` links for chips and the official data.gov.sg source URL.
   Keep SQL/Python fenced and the source section consistent; replace contradictory instructions.
7. Preserve strict chart filename validation and web's read-only mount. Verify an actual returned
   PNG loads and missing files give useful UI feedback. `Markdown.tsx` already exits its loading
   state on image error; improve the error presentation if needed rather than assuming it hangs.
8. Recheck ingestion completeness against current code. The historical truncated-cache reproducer
   targets an older `_frame`; current ingestion writes temporary files and publishes atomically.
   Exercise failed pagination/conversion and verify no partial cache is published. Assess freshness
   separately: `_cached` still accepts existing files without source timestamp revalidation.
   Record cache provenance/limitations for acceptance; a hit alone proves neither freshness nor
   completeness. Any policy change belongs in the dataset service, not an invented prompt guarantee.

**Primary files:** `services/hermes/config.yaml`, `SOUL.md`, targeted dataset execution code/tests
if concurrency or completeness checks require fixes, chart route, and Markdown error rendering.
Keep all data.gov.sg HTTP in `datagov.py` and preserve versioned cache representations.

**Verification and exit gate:** API tool discovery and analysis still work with the reduced
surface; unsupported controls have a visible bounded outcome; concurrency/resource tests pass;
real charts, source chips, official links, and reproducible SQL render. Cache completeness and
freshness conclusions are recorded against this revision, not copied from the old audit.

## Stage 7 — Make Compose perform preparation and startup

**Outcome:** after one-time prerequisites, the user runs one command and receives a ready local
application, with no Hermes TUI or manual embedding command.

**Work**

1. Add default-profile `hermes-api` using the pinned Hermes build, existing CA/model environment,
   healthy qmd/datagov dependencies, `init: true`, `restart: unless-stopped`, and a graceful stop
   budget. Use `command: ["hermes", "gateway", "run"]`; the entrypoint executes arguments directly.
2. Give it `hermes-api-state:/root/.hermes`, separate from `hermes-state`. Do not attach CLI stdin,
   TTY, or transcript export mounts. Keep the CLI-profile service usable independently.
3. Fix `services/hermes/entrypoint.sh` for the gateway path: use `exec` or explicit signal forwarding
   so SIGTERM reaches Hermes. The current final `"$@"` launches a child; `init: true` alone does not
   establish correct forwarding. Preserve CLI per-session export behavior and test shutdown.
4. Add `API_SERVER_KEY` to `.env.example` with generation instructions (`openssl rand -hex 32`).
   Fail clearly when missing/placeholder; never commit a real value. Wire environment as follows:

   | Container | Server-only environment |
   |---|---|
   | Hermes API | `API_SERVER_ENABLED=true`, `API_SERVER_HOST=0.0.0.0`, `API_SERVER_PORT=8642`, `API_SERVER_KEY` |
   | Web | `HERMES_API_URL=http://hermes-api:8642`, `HERMES_API_KEY` mapped from the same secret |

5. Publish web as `127.0.0.1:3000:3000`. Keep Hermes internal; no browser CORS configuration is
   needed. Remove default qmd/datagov host port publishing or make it an explicit diagnostic
   override so the normal browser stack publishes only web. Keep model credentials out of
   datagov-mcp and all secrets out of `NEXT_PUBLIC_` variables.
6. Change qmd startup to `qmd update`, then incremental `qmd embed --timeout 0`, then MCP serving.
   Retain the completed-indexer dependency, persistent cache, and one index writer. This deliberately
   replaces manual embedding; unchanged vectors are reused. Fail on preparation errors rather
   than serving hybrid search as ready without its vectors.
7. Allow roughly 20 minutes of cold-start health grace, with useful preparation logs and an overall
   Compose wait budget. Use cheap routine liveness checks; add startup preflight for required Runs
   capabilities, durable idempotency, usable retrieval, and both MCP connections. Do not infer
   readiness solely from open ports or `/health/detailed` HTTP 200.
8. Make web depend on gateway readiness and return bounded runtime failures if dependencies later
   fail. Compose dependency health gates startup; it does not repair later failures automatically.
   Verify chart/cache write permissions for UID 1000 on Linux and read-only access from web.
9. Keep config/SOUL copying at startup and document image rebuilds after checked-in changes.
   Preserve the CA bundle path and `CUSTOM_URL` as already `/v1`-equivalent.

Target command:

```bash
docker compose up --build -d --wait --wait-timeout 1800
```

One-time prerequisites remain Docker/Compose (and Colima where used), valid `.env` credentials,
the host CA bundle and writable host data directories. The qmd build fetches its source from GitHub. If startup
embedding later becomes operationally expensive, a separate one-shot preparation job can replace
it; that refinement is not required for the initial local release.

**Primary files:** `docker-compose.yml`, `.env.example`, Hermes Dockerfile/entrypoint/config,
`services/qmd/entrypoint.sh`, and startup preflight helpers only where needed.

**Verification and exit gate:** `docker compose config --quiet` passes; an isolated empty-data
startup reaches a working browser using the target command; a retained-cache restart reuses
embeddings and sessions. Missing keys, embedding failure, and unavailable MCP produce clear
startup failures. Do not erase the developer's existing cache or volumes to perform the cold test.
Graceful shutdown reaches Hermes and preserves state; default host exposure is web localhost only.

## Stage 8 — Run acceptance and publish the local runbook

**Completed 27 October 2026:** [results, repairs and evidence](stage8-acceptance-2026-10-26/README.md). Stage 9 remains pending.

**Outcome:** the local integration has reproducible evidence for correctness and failure recovery,
and another developer can start and operate it from the documentation.

Run focused store/adapter/lifecycle tests introduced above, the existing label check, and the web
build. Run the dataset/indexer checks when Stage 6 or startup changes touch their behavior:

```bash
cd web
node --test app/chat/toolLabel.test.ts
npm run build
```

```bash
# From the repository root; these existing suites intentionally exercise live data.gov.sg.
docker compose run --rm datagov-mcp python -m pytest test_server.py -v
docker compose run --rm indexer python test_corpus.py
```

Keep new API-shape assertions live; use fixtures for deterministic stream/storage faults. Include
the new test commands in README once their locations are established. Complete this browser matrix:

| Scenario | Acceptance evidence |
|---|---|
| Fresh data and retained-cache startup | One target Compose command; readiness includes prepared retrieval; no TUI/manual embed |
| Find dengue datasets | Real qmd retrieval and valid source links; discovery does not load dataset rows |
| HDB average by flat type in 2024, with SQL/chart | Real schema/load/SQL/chart calls; valid PNG; values independently recomputed from the same source |
| Follow-up: only 4-room flats | Same API session and previous tool facts available; accurate narrowed result |
| Same opening in two chats/users | Distinct server sessions; cross-owner create/status/events/stop attempts denied under the current app identity model |
| Duplicate submit and lost acceptance response | One admitted run, one user turn, one final display result |
| Refresh/chat navigation during slow tool | Original run continues; restored text has no missing prefix or duplicate deltas |
| Web restart while Hermes works | Existing turn recovered; completion while web was down reconciles on read |
| Replay gap/stream expiry | Recovering/status path; no automatic re-execution |
| Stop and gateway restart | Truthful stopping/interrupted/unknown states; blocked unresolved turns |
| Failed/partial output | Useful text retained; incompleteness remains visible after reload |
| Unsupported approval/clarification | Clear explanation plus explicit Stop; no indefinite waiting |
| Simultaneous admission / tool calls | Capacity limit observed; no mixed chart/stdout state |
| Missing chart / source navigation | Clear artifact failure; internal chips and official source links work |
| Load failure and warm cache | No partially published dataset; freshness limitations accurately recorded |

Capture sanitized app turn/run IDs, event/status samples, final Markdown, dataset IDs, actual
installed revisions, test results, and independent arithmetic checks in a dated `docs/` evidence
folder. Progress events prove execution occurred; they do not prove the computed answer is right.
Use [the existing live-evaluation style](hermes-live-evaluation.md) and include failures or caveats.

Update `README.md` to describe the live architecture, environment/setup, startup, Stop/reconnect
behavior, tests, and known limits. Remove obsolete claims that chat is mock or that the integration
only changes one route. Keep the CLI workflow documented alongside the browser workflow.

The runbook must cover logs/readiness inspection, cold-start timing, corpus refresh followed by
update/embed, config/SOUL rebuilds, unknown/expired turn reconciliation, chart/cache permissions,
and retention. `docker compose down` preserves named state; `down -v` deletes it. Identify both
app bind-mounted JSON and the separate Hermes API volume as state to preserve together.

**Exit gate — local release:** every required matrix row has a recorded result, no unresolved
failure undermines turn ownership/admission/recovery or numerical correctness, and any remaining
cache freshness or long-outage limitations are explicit. A fresh developer can follow README to
reach a real browser answer. Stage 9 remains a separate access-widening gate.

## Stage 9 — Harden before shared or untrusted access

**Outcome:** identity and execution isolation are suitable for the intended shared deployment.
This is outside the initial trusted local demo; complete it before changing that access boundary.

- Replace the shared password and unsigned username cookie with real authenticated sessions.
  Existing ownership checks only isolate users as strongly as the app's identity mechanism.
- Protect state-changing routes against cross-origin abuse; enforce session expiry and request
  limits. Re-run ownership tests using the actual authentication implementation.
- Enforce chart ownership and define artifact retention/deletion. A valid filename is not proof
  the requesting user owns the chart; the current chart endpoint does not establish that mapping.
- Revisit in-process model-written pandas execution, network egress, and per-user/per-call isolation.
  Preserve current container limits and keep credentials away from dataset execution. Do not
  widen egress or grant credentials as an integration shortcut.
- Move app updates to transactional storage before running multiple web processes/replicas.
  Reassess resource/concurrency budgets, backup/restore, output retention, and recovery beyond
  Hermes' current TTLs for the intended availability requirements.

**Exit gate:** authenticated cross-user execution/artifact isolation and deployment-specific
resource/recovery checks pass. Widening access is an explicit deployment decision after these
checks, not an incidental change to the Compose port binding.

## Source references

These are the implementation starting points. Sibling-source links require that checkout beside
this repository; Stage 0 must verify their contract against the actual pinned image.

- [README architecture and API quirks](../README.md)
- [Current JSON store](../web/app/users.ts), [profile/login writers](../web/app/actions.ts),
  [chat persistence route](../web/app/api/chats/route.ts)
- [Mock route and old event contract](../web/app/api/chat/route.ts),
  [chat client](../web/app/chat/ChatApp.tsx), [Markdown renderer](../web/app/chat/Markdown.tsx),
  [tool labels](../web/app/chat/toolLabel.ts), [chart endpoint](../web/app/api/charts/[file]/route.ts)
- [Compose](../docker-compose.yml), [Hermes Dockerfile](../services/hermes/Dockerfile),
  [Hermes entrypoint](../services/hermes/entrypoint.sh),
  [config](../services/hermes/config.yaml), [SOUL](../services/hermes/SOUL.md),
  [qmd entrypoint](../services/qmd/entrypoint.sh)
- [Dataset execution and cache](../services/datagov-mcp/server.py),
  [historical evaluation](hermes-live-evaluation.md),
  [transport reassessment](hermes-transport-reassessment.md)
- [Hermes API/Runs contract](../../hermes-agent-TAP/website/docs/user-guide/features/api-server.md),
  [Runs implementation](../../hermes-agent-TAP/gateway/platforms/api_server_runs.py),
  [idempotency ledger](../../hermes-agent-TAP/gateway/platforms/api_server_run_idempotency.py),
  [API capabilities and TTLs](../../hermes-agent-TAP/gateway/platforms/api_server.py),
  [toolset definitions](../../hermes-agent-TAP/toolsets.py)
